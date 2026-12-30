package workflows

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/eriicafes/go-workflow"
)

// Start starts the named workflow with a JSON input and returns the run's ID.
func Start(ctx context.Context, name string, body json.RawMessage) (string, error) {
	var in input
	if err := json.Unmarshal(body, &in); err != nil {
		return "", err
	}
	switch name {
	case "sequential":
		return id(workflow.Start(ctx, SequentialInput{input: in}))
	case "fanout":
		return id(workflow.Start(ctx, FanoutInput{input: in}))
	case "resume":
		return id(workflow.Start(ctx, ResumeInput{input: in}))
	case "payload":
		return id(workflow.Start(ctx, PayloadInput{input: in}))
	}
	return "", fmt.Errorf("unknown workflow %q", name)
}

func id(run *workflow.Run[int], err error) (string, error) {
	if err != nil {
		return "", err
	}
	return run.ID(), nil
}
