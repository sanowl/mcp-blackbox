package proxy

import (
	"strconv"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

type ClassifyInput struct {
	RequestError    string
	StreamError     string
	HTTPStatus      *int
	HasRPCError     bool
	RPCErrorMessage string
}

type Classification struct {
	Status      model.TraceStatus
	ErrorDetail string
}

func Classify(input ClassifyInput) Classification {
	if input.RequestError != "" {
		return Classification{Status: model.StatusError, ErrorDetail: input.RequestError}
	}

	if input.StreamError != "" {
		return Classification{Status: model.StatusError, ErrorDetail: input.StreamError}
	}

	if input.HTTPStatus != nil && (*input.HTTPStatus < 200 || *input.HTTPStatus >= 300) {
		return Classification{Status: model.StatusError, ErrorDetail: "HTTP " + strconv.Itoa(*input.HTTPStatus)}
	}

	if input.HasRPCError {
		detail := input.RPCErrorMessage
		if detail == "" {
			detail = "JSON-RPC error"
		}
		return Classification{Status: model.StatusError, ErrorDetail: detail}
	}

	return Classification{Status: model.StatusOK}
}
