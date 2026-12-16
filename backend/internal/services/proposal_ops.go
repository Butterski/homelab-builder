package services

import (
	"errors"
	"fmt"
	"slices"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// ErrInvalidExclusion means the operations to leave out are not operations of
// the proposal, or would leave nothing to apply.
var ErrInvalidExclusion = errors.New("invalid exclusion")

// DescribeProposalOps lists the stored, resolved operations of a proposal for a
// review: a label in plain words, the nodes each one touches, and which earlier
// operations it needs. Names are looked up in after, then in before.
func DescribeProposalOps(ops []TopologyOp, before, after *models.Build) []models.ProposalOp {
	names := map[string]string{}
	hostOf := map[string]string{}
	for _, build := range []*models.Build{before, after} {
		if build == nil {
			continue
		}
		for _, node := range build.Nodes {
			id := node.ID.String()
			names[id] = node.Name
			for _, vm := range node.VirtualMachines {
				names[vm.ID.String()] = vm.Name
				hostOf[vm.ID.String()] = id
			}
			for _, component := range node.InternalComponents {
				names[component.ID.String()] = component.Name
				hostOf[component.ID.String()] = id
			}
		}
	}
	nameOf := func(id string) string {
		if name, ok := names[id]; ok && name != "" {
			return name
		}
		return id
	}

	created := map[string]int{}
	list := make([]models.ProposalOp, 0, len(ops))
	for i, op := range ops {
		entry := models.ProposalOp{Index: i, Op: op.Op, NodeIDs: []string{}, DependsOn: []int{}}
		name := ""
		if op.Name != nil {
			name = *op.Name
		}
		if name == "" && op.ID != "" {
			name = nameOf(op.ID)
		}
		switch op.Op {
		case "add_node":
			entry.Label = fmt.Sprintf("Add %s %q", op.Type, name)
		case "update_node":
			entry.Label = fmt.Sprintf("Change %q", nameOf(op.Node))
		case "remove_node":
			entry.Label = fmt.Sprintf("Remove %q", nameOf(op.Node))
		case "connect":
			entry.Label = fmt.Sprintf("Connect %q and %q", nameOf(op.Source), nameOf(op.Target))
		case "disconnect":
			entry.Label = fmt.Sprintf("Disconnect %q and %q", nameOf(op.Source), nameOf(op.Target))
		case "update_connection":
			entry.Label = fmt.Sprintf("Change the cable between %q and %q", nameOf(op.Source), nameOf(op.Target))
		case "add_vm":
			entry.Label = fmt.Sprintf("Add %q on %q", name, nameOf(op.Host))
		case "update_vm":
			entry.Label = fmt.Sprintf("Change %q", nameOf(op.VM))
		case "remove_vm":
			entry.Label = fmt.Sprintf("Remove %q", nameOf(op.VM))
		case "add_component":
			entry.Label = fmt.Sprintf("Add %s %q to %q", op.Type, name, nameOf(op.Node))
		case "remove_component":
			entry.Label = fmt.Sprintf("Remove component %q", nameOf(op.Component))
		case "rename_build":
			entry.Label = fmt.Sprintf("Rename the project to %q", name)
		case "set_plan":
			entry.Label = "Change the game plan"
		default:
			entry.Label = op.Op
		}

		// The nodes the operation touches; for a guest or component, its host.
		touched := []string{op.Node, op.Host, op.Source, op.Target}
		if op.Parent != nil {
			touched = append(touched, *op.Parent)
		}
		if op.Op == "add_node" {
			touched = append(touched, op.ID)
		}
		for _, id := range []string{op.VM, op.Component} {
			touched = append(touched, hostOf[id])
		}
		for _, id := range touched {
			if id != "" && !slices.Contains(entry.NodeIDs, id) {
				entry.NodeIDs = append(entry.NodeIDs, id)
			}
		}

		// What it needs: an entity an earlier operation created, or a cable
		// between the same pair an earlier operation took out.
		references := []string{op.Node, op.Host, op.VM, op.Component, op.Source, op.Target}
		if op.Parent != nil {
			references = append(references, *op.Parent)
		}
		for _, ref := range references {
			if index, ok := created[ref]; ok && ref != "" && !slices.Contains(entry.DependsOn, index) {
				entry.DependsOn = append(entry.DependsOn, index)
			}
		}
		if op.Op == "connect" {
			for _, earlier := range list {
				previous := ops[earlier.Index]
				if previous.Op == "disconnect" && samePair(previous.Source, previous.Target, op.Source, op.Target) &&
					!slices.Contains(entry.DependsOn, earlier.Index) {
					entry.DependsOn = append(entry.DependsOn, earlier.Index)
				}
			}
		}
		slices.Sort(entry.DependsOn)
		if op.ID != "" {
			created[op.ID] = i
		}
		list = append(list, entry)
	}
	return list
}

func samePair(a, b, c, d string) bool {
	return (a == c && b == d) || (a == d && b == c)
}

// DependencyClosure returns exclude together with every operation that needs
// an excluded one, directly or through others, sorted and without duplicates.
func DependencyClosure(list []models.ProposalOp, exclude []int) ([]int, error) {
	out := map[int]bool{}
	for _, index := range exclude {
		if index < 0 || index >= len(list) {
			return nil, ErrInvalidExclusion
		}
		out[index] = true
	}
	// Operations depend only on earlier ones, so one pass in order is enough.
	for _, entry := range list {
		for _, dependency := range entry.DependsOn {
			if out[dependency] {
				out[entry.Index] = true
				break
			}
		}
	}
	closure := make([]int, 0, len(out))
	for index := range out {
		closure = append(closure, index)
	}
	slices.Sort(closure)
	return closure, nil
}
