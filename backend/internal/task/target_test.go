package task

import (
	"encoding/json"
	"errors"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	"testing"
)

func TestUnifiedWorkspaceTaskTargetsKeepOwnershipAndProposalChecks(t *testing.T) {
	_, db, _ := specializedSQLite(t, nil)
	if err := db.AutoMigrate(&model.AssistantTurn{}); err != nil {
		t.Fatal(err)
	}
	for _, canvas := range []model.CanvasProject{
		{ID: "canvas", UserID: "owner", PayloadJSON: `{"nodes":[{"id":"target","type":"image"},{"id":"source","type":"director"}]}`},
		{ID: "foreign", UserID: "other", PayloadJSON: `{"nodes":[{"id":"target"}]}`},
	} {
		if err := db.Create(&canvas).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, turn := range []model.AssistantTurn{
		{TurnID: "valid", UserID: "owner", CanvasID: "canvas", State: "settled"},
		{TurnID: "foreign", UserID: "other", CanvasID: "canvas", State: "settled"},
		{TurnID: "other-canvas", UserID: "owner", CanvasID: "elsewhere", State: "settled"},
		{TurnID: "undone", UserID: "owner", CanvasID: "canvas", State: "settled", Undone: true},
	} {
		if err := db.Create(&turn).Error; err != nil {
			t.Fatal(err)
		}
	}
	repo := repository.New(db)
	for _, tc := range []struct {
		name, canvas, node, source, turn, reason string
		proposal                                 bool
	}{
		{name: "design target and director source coexist", node: "target", source: "source"},
		{name: "valid proposal", node: "target", source: "source", turn: "valid", proposal: true},
		{name: "missing target", node: "absent", reason: "task_target_invalid"},
		{name: "missing source", node: "target", source: "absent", reason: "task_target_invalid"},
		{name: "foreign canvas", canvas: "foreign", node: "target", reason: "task_target_invalid"},
		{name: "missing proposal round", node: "target", proposal: true, reason: "task_proposal_invalid"},
		{name: "unknown round", node: "target", turn: "absent", reason: "task_proposal_invalid"},
		{name: "foreign round", node: "target", turn: "foreign", reason: "task_proposal_invalid"},
		{name: "other canvas round", node: "target", turn: "other-canvas", reason: "task_proposal_invalid"},
		{name: "undone round", node: "target", turn: "undone", reason: "task_proposal_invalid"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := json.Marshal(map[string]any{"metadata": map[string]any{"canvasId": tc.canvas, "nodeId": tc.node, "sourceNodeId": tc.source, "assistantTurnId": tc.turn}})
			if err != nil {
				t.Fatal(err)
			}
			task := &model.Task{UserID: "owner", ProjectID: "canvas", InputJSON: string(raw)}
			if tc.proposal {
				operation := "proposal:confirmed"
				task.ClientOperationID = &operation
			}
			err = ValidateTarget(repo, task)
			if tc.reason == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			var appErr *kernel.AppError
			if !errors.As(err, &appErr) || string(appErr.Reason) != tc.reason {
				t.Fatalf("want %s, got %v", tc.reason, err)
			}
		})
	}
}
