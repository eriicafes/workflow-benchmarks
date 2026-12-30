package workflows

import (
	"context"
	"fmt"

	"github.com/eriicafes/go-workflow"
)

type input struct {
	N     int    `json:"n"`
	Size  int    `json:"size"`
	Token string `json:"token"`
}

type SequentialInput struct {
	workflow.Struct[int]
	input
}

type FanoutInput struct {
	workflow.Struct[int]
	input
}

type ResumeInput struct {
	workflow.Struct[int]
	input
}

type PayloadInput struct {
	workflow.Struct[int]
	input
}

type item struct {
	ID    int      `json:"id"`
	Name  string   `json:"name"`
	Price float64  `json:"price"`
	Tags  []string `json:"tags"`
}

type doc struct {
	Revision int    `json:"revision"`
	Items    []item `json:"items"`
}

//use:workflow
func Sequential(ctx context.Context, in SequentialInput) (int, error) {
	return runSteps(ctx, in.N)
}

//use:workflow
func Fanout(ctx context.Context, in FanoutInput) (int, error) {
	inputs := make([]int, in.N)
	for i := range inputs {
		inputs[i] = i
	}
	// All would also record a hook, which the other SDKs don't.
	sum := 0
	for _, result := range workflow.Map(ctx, noop, inputs) {
		value, err := result.Value(ctx)
		if err != nil {
			return 0, err
		}
		sum += value
	}
	return sum, nil
}

//use:workflow
func Resume(ctx context.Context, in ResumeInput) (int, error) {
	hook := workflow.CreateHook[int](ctx, workflow.HookOptions{Token: in.Token})
	sum, err := runSteps(ctx, in.N)
	if err != nil {
		return 0, err
	}
	value, err := hook.Next(ctx)
	return sum + value, err
}

//use:workflow
func Payload(ctx context.Context, in PayloadInput) (int, error) {
	current, err := workflow.Step(ctx, makeDoc, in.Size)
	for i := 0; i < in.N && err == nil; i++ {
		current, err = workflow.Step(ctx, revise, current)
	}
	return current.Revision*1_000_000 + len(current.Items), err
}

func runSteps(ctx context.Context, n int) (int, error) {
	sum := 0
	for i := range n {
		value, err := workflow.Step(ctx, noop, i)
		if err != nil {
			return 0, err
		}
		sum += value
	}
	return sum, nil
}

//use:step
func noop(_ context.Context, i int) (int, error) {
	return i, nil
}

//use:step
func makeDoc(_ context.Context, size int) (doc, error) {
	items := make([]item, size)
	for id := range items {
		items[id] = item{
			ID:    id,
			Name:  fmt.Sprintf("Item number %d", id),
			Price: float64(id) + 0.5,
			Tags:  []string{"alpha", "beta", fmt.Sprintf("tag-%d", id)},
		}
	}
	return doc{Items: items}, nil
}

//use:step
func revise(_ context.Context, current doc) (doc, error) {
	current.Revision++
	return current, nil
}
