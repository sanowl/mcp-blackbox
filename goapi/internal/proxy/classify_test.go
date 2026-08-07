package proxy

import (
	"testing"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

func status(value int) *int {
	return &value
}

func TestClassify(t *testing.T) {
	cases := []struct {
		name       string
		input      ClassifyInput
		wantStatus model.TraceStatus
		wantDetail string
	}{
		{
			name:       "a clean 200 is ok",
			input:      ClassifyInput{HTTPStatus: status(200)},
			wantStatus: model.StatusOK,
		},
		{
			name:       "202 for a notification is ok",
			input:      ClassifyInput{HTTPStatus: status(202)},
			wantStatus: model.StatusOK,
		},
		{
			name:       "a transport failure wins over everything",
			input:      ClassifyInput{RequestError: "Timed out", HTTPStatus: status(200), HasRPCError: true},
			wantStatus: model.StatusError,
			wantDetail: "Timed out",
		},
		{
			name:       "a broken stream is an error",
			input:      ClassifyInput{StreamError: "Stream interrupted: unexpected EOF", HTTPStatus: status(200)},
			wantStatus: model.StatusError,
			wantDetail: "Stream interrupted: unexpected EOF",
		},
		{
			name:       "a stream failure outranks an rpc error",
			input:      ClassifyInput{StreamError: "Client disconnected", HasRPCError: true, RPCErrorMessage: "boom"},
			wantStatus: model.StatusError,
			wantDetail: "Client disconnected",
		},
		{
			name:       "a 4xx is an error",
			input:      ClassifyInput{HTTPStatus: status(401)},
			wantStatus: model.StatusError,
			wantDetail: "HTTP 401",
		},
		{
			name:       "a 5xx is an error",
			input:      ClassifyInput{HTTPStatus: status(503)},
			wantStatus: model.StatusError,
			wantDetail: "HTTP 503",
		},
		{
			name:       "a 3xx is an error",
			input:      ClassifyInput{HTTPStatus: status(302)},
			wantStatus: model.StatusError,
			wantDetail: "HTTP 302",
		},
		{
			name:       "a 199 is an error",
			input:      ClassifyInput{HTTPStatus: status(199)},
			wantStatus: model.StatusError,
			wantDetail: "HTTP 199",
		},
		{
			name:       "an rpc error inside a 200 is an error",
			input:      ClassifyInput{HTTPStatus: status(200), HasRPCError: true, RPCErrorMessage: "Method not found"},
			wantStatus: model.StatusError,
			wantDetail: "Method not found",
		},
		{
			name:       "an rpc error with no message still reads as one",
			input:      ClassifyInput{HTTPStatus: status(200), HasRPCError: true},
			wantStatus: model.StatusError,
			wantDetail: "JSON-RPC error",
		},
		{
			name:       "an http error outranks an rpc error",
			input:      ClassifyInput{HTTPStatus: status(500), HasRPCError: true, RPCErrorMessage: "Method not found"},
			wantStatus: model.StatusError,
			wantDetail: "HTTP 500",
		},
		{
			name:       "a missing status with no other signal is ok",
			input:      ClassifyInput{},
			wantStatus: model.StatusOK,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			got := Classify(testCase.input)

			if got.Status != testCase.wantStatus {
				t.Fatalf("status = %s, want %s", got.Status, testCase.wantStatus)
			}
			if got.ErrorDetail != testCase.wantDetail {
				t.Fatalf("errorDetail = %q, want %q", got.ErrorDetail, testCase.wantDetail)
			}
		})
	}
}
