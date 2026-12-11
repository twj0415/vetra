package main

import (
	"flag"
	"fmt"
)

var canvasMutations = map[string]struct {
	verb string
	run  func(*client, []string) error
}{
	"node":  {verb: "update", run: runCanvasNodeUpdate},
	"nodes": {verb: "create", run: runCanvasNodesCreate},
	"edge":  {verb: "create", run: runCanvasEdgeCreate},
}

func runCanvasMutation(c *client, subject string, args []string) error {
	command := canvasMutations[subject]
	if len(args) == 0 {
		return &cliError{code: exitUsage, reason: "missing_subcommand",
			msg: fmt.Sprintf("canvas %s 需要子命令 %s", subject, command.verb)}
	}
	if args[0] != command.verb {
		return &cliError{code: exitUsage, reason: "unknown_subcommand",
			msg: fmt.Sprintf("未知的 canvas %s 子命令 %q（只支持 %s）", subject, args[0], command.verb)}
	}
	return command.run(c, args[1:])
}

type canvasMutation struct {
	canvasID  string
	revision  int64
	requestID string
	jsonOut   bool
}

func canvasMutationFlags(command string) (*flag.FlagSet, *canvasMutation) {
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	write := new(canvasMutation)
	flags.StringVar(&write.canvasID, "canvas", "", "画布 ID")
	flags.Int64Var(&write.revision, "expected-revision", 0, "读取画布时的 revision（必填）")
	flags.StringVar(&write.requestID, "op-id", "", "幂等键（必填）")
	flags.BoolVar(&write.jsonOut, "json", false, "输出 JSON")
	return flags, write
}

func (w *canvasMutation) complete() bool {
	return w.canvasID != "" && w.revision > 0 && w.requestID != ""
}

func (w *canvasMutation) apply(c *client, operation string, params map[string]any) error {
	params["canvasId"] = w.canvasID
	params["expectedRevision"] = w.revision
	raw, err := c.callOp(operation, w.requestID, mustJSON(params))
	if err != nil {
		return err
	}
	return printResult(raw, w.jsonOut)
}
