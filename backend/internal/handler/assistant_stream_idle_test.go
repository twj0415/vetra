package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

// 对话流的时长由“两行输出之间的静默”约束，而不是总时长：
// 卡住的流要被截断，持续有输出的长轮次不能被截断。两个方向都要钉住。
func shortenStreamIdle(t *testing.T, idle time.Duration) {
	t.Helper()
	previous := agentHostStreamIdle
	agentHostStreamIdle = idle
	t.Cleanup(func() { agentHostStreamIdle = previous })
}

func chatBody(t *testing.T, env *assistantTestEnv, requestID string) string {
	t.Helper()
	encoded, err := json.Marshal(map[string]any{"canvasId": env.canvasID, "message": "hello", "clientRequestId": requestID})
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func TestChatStreamIsCutWhenHostGoesSilent(t *testing.T) {
	shortenStreamIdle(t, 600*time.Millisecond)
	hostSawClose := make(chan struct{})
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/chat" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "application/x-ndjson")
			w.WriteHeader(http.StatusOK)
			_ = json.NewEncoder(w).Encode(map[string]any{"type": "text_delta", "delta": "first line"})
			w.(http.Flusher).Flush()
			// 之后一直不再输出：代理在静默窗口后必须主动断开上游。
			<-r.Context().Done()
			close(hostSawClose)
		})
	})
	useEnvProvider(t, "chat-completion")

	started := time.Now()
	response := env.call(t, http.MethodPost, "/assistant/chat", chatBody(t, env, "idle-silent"))
	elapsed := time.Since(started)

	if elapsed < 400*time.Millisecond {
		t.Fatalf("流在静默窗口之前就被截断了: %v", elapsed)
	}
	if elapsed > 10*time.Second {
		t.Fatalf("静默的流没有被截断，请求挂了 %v", elapsed)
	}
	if !strings.Contains(response.Body.String(), "first line") {
		t.Fatalf("截断前已收到的输出必须转发给浏览器: %q", response.Body.String())
	}
	select {
	case <-hostSawClose:
	case <-time.After(5 * time.Second):
		t.Fatal("代理没有断开到宿主的连接，宿主那一侧一直挂着")
	}
}

func TestChatStreamThatKeepsProducingIsNotCut(t *testing.T) {
	shortenStreamIdle(t, 600*time.Millisecond)
	const lines = 10
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				TurnID string `json:"turnId"`
			}
			if r.URL.Path != "/chat" || json.NewDecoder(r.Body).Decode(&body) != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			w.Header().Set("Content-Type", "application/x-ndjson")
			w.WriteHeader(http.StatusOK)
			encoder := json.NewEncoder(w)
			// 总时长（约 1 秒）超过静默窗口（0.6 秒），但相邻两行的间隔远小于它。
			for i := 0; i < lines; i++ {
				_ = encoder.Encode(map[string]any{"type": "text_delta", "delta": "x"})
				w.(http.Flusher).Flush()
				time.Sleep(100 * time.Millisecond)
			}
			_ = encoder.Encode(map[string]any{"type": "turn_end", "turnId": body.TurnID, "reply": "done"})
		})
	})
	useEnvProvider(t, "chat-completion")

	started := time.Now()
	response := env.call(t, http.MethodPost, "/assistant/chat", chatBody(t, env, "idle-busy"))
	elapsed := time.Since(started)

	if elapsed < time.Duration(lines)*100*time.Millisecond {
		t.Fatalf("测试前提不成立：总时长 %v 没有超过静默窗口，无法区分“总时长”和“静默”", elapsed)
	}
	text := response.Body.String()
	if got := strings.Count(text, `"type":"text_delta"`); got != lines {
		t.Fatalf("持续输出的长轮次被截断了: 收到 %d/%d 行\n%s", got, lines, text)
	}
	if !strings.Contains(text, `"type":"turn_end"`) {
		t.Fatalf("长轮次没有收到结算回执: %s", text)
	}
}
