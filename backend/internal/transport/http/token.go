package httptransport

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net/http"
)

const LaunchTokenHeader = "X-Desktop-Token"

type desktopAuthenticatedKey struct{}
type nativeDesktopOriginKey struct{}

// WithNativeDesktopOrigin is applied by the outer listener only after checking
// the native shell origin and local endpoint; it is not an auth credential.
func WithNativeDesktopOrigin(r *http.Request) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), nativeDesktopOriginKey{}, true))
}

func NativeDesktopOrigin(r *http.Request) bool {
	ok, _ := r.Context().Value(nativeDesktopOriginKey{}).(bool)
	return ok
}

// DesktopAuthenticated can only be set after the launch credential was verified.
func DesktopAuthenticated(r *http.Request) bool {
	trusted, _ := r.Context().Value(desktopAuthenticatedKey{}).(bool)
	return trusted
}

func NewLaunchToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func RequireLaunchToken(token string) func(http.Handler) http.Handler {
	want := []byte(token)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodOptions || r.URL.Path == "/api/health/live" {
				next.ServeHTTP(w, r)
				return
			}
			got := []byte(r.Header.Get(LaunchTokenHeader))
			if len(want) == 0 || len(got) != len(want) || subtle.ConstantTimeCompare(got, want) != 1 {
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.WriteHeader(http.StatusForbidden)
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code":   http.StatusForbidden,
					"data":   nil,
					"msg":    "桌面运行时授权无效",
					"reason": "desktop_token_required",
				})
				return
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), desktopAuthenticatedKey{}, true)))
		})
	}
}
