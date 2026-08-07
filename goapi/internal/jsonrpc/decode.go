package jsonrpc

const MethodToolsCall = "tools/call"

type RequestFacts struct {
	Method         string
	ID             string
	ToolName       string
	IsNotification bool
	BatchSize      int
}

type ResponseFacts struct {
	ErrorCode    *int
	ErrorMessage string
	ToolFailed   bool
	IDs          []string
}

func DecodeRequest(value any) RequestFacts {
	messages := Messages(value)
	if len(messages) == 0 {
		return RequestFacts{}
	}

	first := messages[0]
	method, _ := first.String("method")
	id, hasID := NormalizeID(first["id"])

	return RequestFacts{
		Method:         method,
		ID:             id,
		ToolName:       toolName(method, first),
		IsNotification: method != "" && !hasID,
		BatchSize:      len(messages),
	}
}

func DecodeResponse(value any) ResponseFacts {
	messages := Messages(value)
	facts := ResponseFacts{}

	for _, message := range messages {
		if envelope, ok := message.Record("error"); ok && facts.ErrorCode == nil && facts.ErrorMessage == "" {
			if code, ok := envelope.Int("code"); ok {
				facts.ErrorCode = &code
			}
			facts.ErrorMessage, _ = envelope.String("message")
		}

		if result, ok := message.Record("result"); ok && result.Bool("isError") {
			facts.ToolFailed = true
		}

		if id, ok := NormalizeID(message["id"]); ok {
			facts.IDs = append(facts.IDs, id)
		}
	}

	return facts
}

func ProtocolVersion(value any) string {
	for _, message := range Messages(value) {
		if version, ok := message.String("protocolVersion"); ok {
			return version
		}

		result, ok := message.Record("result")
		if !ok {
			continue
		}
		if version, ok := result.String("protocolVersion"); ok {
			return version
		}

		params, ok := message.Record("params")
		if !ok {
			continue
		}
		if version, ok := params.String("protocolVersion"); ok {
			return version
		}
	}
	return ""
}

func toolName(method string, message Message) string {
	if method != MethodToolsCall {
		return ""
	}
	params, ok := message.Record("params")
	if !ok {
		return ""
	}
	name, _ := params.String("name")
	return name
}
