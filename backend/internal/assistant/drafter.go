package assistant

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/google/uuid"
)

// EventDraft carries the build as a proposal that is still being written
// would make it.
const EventDraft = "draft"

// draftInterval bounds how often a draft is sent while operations arrive.
const draftInterval = 300 * time.Millisecond

// draftNamespace seeds the ids of entities a draft adds, so the same
// operation adds the same entity in every draft of one call.
var draftNamespace = uuid.MustParse("6f3b1c2e-8a1d-4f57-9a3e-2c4b5d6e7f80")

// drafter turns the operations of a propose_changes call into drafts of the
// build while the model writes them. Operations are fed from the stream; a
// worker applies the newest set and emits it, at most once per draftInterval
// and always once after the last operation.
type drafter struct {
	turn  *Turn
	step  int
	index int
	emit  func(Event)
	seed  string

	scanner opScanner
	ops     []services.TopologyOp
	base    *models.Build

	pending  chan []services.TopologyOp
	stop     chan struct{}
	done     chan struct{}
	last     time.Time
	finished bool
}

func newDrafter(turn *Turn, step, index int, emit func(Event)) *drafter {
	d := &drafter{
		turn: turn, step: step, index: index, emit: emit,
		seed:    fmt.Sprintf("%s/%d/%d", turn.thread.ID, step, index),
		pending: make(chan []services.TopologyOp, 1),
		stop:    make(chan struct{}),
		done:    make(chan struct{}),
	}
	go d.run()
	return d
}

// feed takes the next piece of the call's arguments.
func (d *drafter) feed(fragment string) {
	if d.finished {
		return
	}
	added := false
	for _, raw := range d.scanner.Write(fragment) {
		var op services.TopologyOp
		if json.Unmarshal(raw, &op) != nil {
			continue
		}
		// Ids are the server's: a draft gives each added entity one that
		// stays the same while the call grows.
		op.ID = ""
		switch op.Op {
		case "add_node", "add_vm", "add_component":
			op.ID = uuid.NewSHA1(draftNamespace, []byte(fmt.Sprintf("%s/%d", d.seed, len(d.ops)))).String()
		}
		d.ops = append(d.ops, op)
		added = true
	}
	if !added {
		return
	}
	snapshot := append([]services.TopologyOp(nil), d.ops...)
	// Latest wins: an older set still waiting is replaced.
	select {
	case <-d.pending:
	default:
	}
	d.pending <- snapshot
}

// finish drafts what is still waiting and stops the worker. Nothing is
// emitted after it returns.
func (d *drafter) finish() {
	if d.finished {
		return
	}
	d.finished = true
	close(d.stop)
	<-d.done
}

func (d *drafter) run() {
	defer close(d.done)
	for {
		var ops []services.TopologyOp
		select {
		case ops = <-d.pending:
		case <-d.stop:
			select {
			case ops = <-d.pending:
				d.draft(ops)
			default:
			}
			return
		}
		if wait := draftInterval - time.Since(d.last); wait > 0 {
			select {
			case <-time.After(wait):
			case <-d.stop:
			}
		}
		select {
		case newer := <-d.pending:
			ops = newer
		default:
		}
		d.draft(ops)
	}
}

func (d *drafter) draft(ops []services.TopologyOp) {
	d.last = time.Now()
	deps := d.turn.agent.deps
	if d.base == nil {
		base, err := deps.Builds.GetOwned(d.turn.build.ID, d.turn.userID)
		if err != nil {
			log.Printf("assistant: loading the build for a draft failed: %v", err)
			return
		}
		d.base = base
	}
	payload := map[string]any{"step": d.step, "index": d.index, "operations": len(ops)}
	build, diff, err := deps.Proposals.DraftTopology(d.base, d.turn.userID, ops)
	if err != nil {
		var opErr *services.OpError
		if !errors.As(err, &opErr) {
			log.Printf("assistant: drafting a proposal failed: %v", err)
			return
		}
		payload["error"] = opErr.Error()
		d.emit(Event{Type: EventDraft, Data: payload})
		return
	}
	build.Thumbnail = ""
	payload["diff"] = diff
	payload["build"] = build
	d.emit(Event{Type: EventDraft, Data: payload})
}
