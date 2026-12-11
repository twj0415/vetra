package handler

import (
	"strings"
	"testing"
)

func TestValidAssistantQuestionAnswers(t *testing.T) {
	answer := func(question, text string) assistantQuestionAnswer {
		return assistantQuestionAnswer{TurnID: "origin", QuestionID: question, Text: text}
	}
	single := answer("q1", "竖版")
	group := []assistantQuestionAnswer{answer("q1", "竖版"), answer("q2", "猫")}
	cases := []struct {
		name    string
		message string
		single  *assistantQuestionAnswer
		group   []assistantQuestionAnswer
		valid   bool
	}{
		{"none", "你好", nil, nil, true},
		{"single matches message", "竖版", &single, nil, true},
		{"single must equal message", "别的", &single, nil, false},
		{"group with summary message", "尺寸？\n竖版\n\n主体？\n猫", nil, group, true},
		{"both forms at once", "竖版", &single, group, false},
		{"duplicate question", "x", nil, []assistantQuestionAnswer{answer("q1", "a"), answer("q1", "b")}, false},
		{"mixed origin turns", "x", nil, []assistantQuestionAnswer{answer("q1", "a"), {TurnID: "other", QuestionID: "q2", Text: "b"}}, false},
		{"blank answer", "x", nil, []assistantQuestionAnswer{answer("q1", "a"), answer("q2", " ")}, false},
		{"more than three", "x", nil, []assistantQuestionAnswer{answer("a", "1"), answer("b", "2"), answer("c", "3"), answer("d", "4")}, false},
		{"empty summary", " ", nil, group, false},
		{"oversized summary", strings.Repeat("长", 6000), nil, group, false},
	}
	for _, item := range cases {
		if got := validAssistantQuestionAnswers(item.message, item.single, item.group); got != item.valid {
			t.Errorf("%s: got %v want %v", item.name, got, item.valid)
		}
	}
}
