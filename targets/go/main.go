// Serves the benchmark's workflows on the World that WORLD names.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/eriicafes/go-workflow"
	localworld "github.com/eriicafes/go-workflow/worlds/local"
	postgresworld "github.com/eriicafes/go-workflow/worlds/postgres"
	"github.com/eriicafes/go-workflow/worlds/worldkit"

	"github.com/eriicafes/workflow-benchmarks/targets/go/workflows"
)

func main() {
	world, err := openWorld(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	if world, ok := world.(*postgresworld.World); ok {
		mux.Handle(worldkit.BasePath, postgresworld.Handler(world, workflow.Registered()))
	}
	handle(mux, "POST /start", startRuns)
	handle(mux, "POST /resume", resume)
	handle(mux, "POST /result", result)
	handle(mux, "POST /cpu", cpu)

	listener, err := net.Listen("tcp", "127.0.0.1:"+os.Getenv("PORT"))
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("ready")
	log.Fatal(http.Serve(listener, workflow.Middleware(mux, world)))
}

func openWorld(ctx context.Context) (workflow.World, error) {
	if os.Getenv("WORLD") == "local" {
		return localworld.Open(ctx, localworld.Config{Executor: workflow.Registered()})
	}
	if os.Getenv("ROLE") == "queue" {
		// Without an executor its workers post deliveries to the base URL.
		return postgresworld.Open(ctx, postgresworld.Config{})
	}
	return postgresworld.Open(ctx, postgresworld.Config{Executor: workflow.Registered()})
}

type startInput struct {
	Workflow    string            `json:"workflow"`
	Inputs      []json.RawMessage `json:"inputs"`
	Concurrency int               `json:"concurrency"`
}

type startedRun struct {
	ID      string  `json:"id"`
	At      float64 `json:"at"`
	StartMs float64 `json:"startMs"`
}

func startRuns(ctx context.Context, in startInput) ([]startedRun, error) {
	runs := make([]startedRun, len(in.Inputs))
	errs := make([]error, in.Concurrency)
	var next atomic.Int64
	var group sync.WaitGroup
	for worker := range in.Concurrency {
		group.Go(func() {
			for {
				i := int(next.Add(1)) - 1
				if i >= len(in.Inputs) {
					return
				}
				at := time.Now()
				id, err := workflows.Start(ctx, in.Workflow, in.Inputs[i])
				if err != nil {
					errs[worker] = err
					return
				}
				runs[i] = startedRun{ID: id, At: epochMs(at), StartMs: float64(time.Since(at)) / 1e6}
			}
		})
	}
	group.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return runs, nil
}

type resumeInput struct {
	Token string `json:"token"`
	Value int    `json:"value"`
}

func resume(ctx context.Context, in resumeInput) (map[string]float64, error) {
	at := time.Now()
	err := workflow.ResumeHook(ctx, in.Token, in.Value)
	return map[string]float64{"at": epochMs(at)}, err
}

type resultInput struct {
	ID string `json:"id"`
}

func result(ctx context.Context, in resultInput) (int, error) {
	run, err := workflow.GetRun[int](ctx, in.ID)
	if err != nil {
		return 0, err
	}
	return run.Value(ctx)
}

func cpu(context.Context, struct{}) (float64, error) {
	var usage syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &usage); err != nil {
		return 0, err
	}
	return float64(usage.Utime.Nano()+usage.Stime.Nano()) / 1e6, nil
}

func epochMs(t time.Time) float64 { return float64(t.UnixMicro()) / 1e3 }

func handle[In, Out any](mux *http.ServeMux, pattern string, fn func(context.Context, In) (Out, error)) {
	mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		var in In
		err := json.NewDecoder(r.Body).Decode(&in)
		var out Out
		if err == nil {
			out, err = fn(r.Context(), in)
		}
		if err != nil {
			log.Print(err)
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode(out)
	})
}
