package app

import (
	"log"
	"time"

	"infinite-canvas/backend/internal/model"
)

const (
	// assistantTurnStaleAfter 远超单轮预算（每轮最多 40 次模型请求）能跑完的时间：超过它仍未结束的轮次，
	// 只可能是宿主崩溃、连接中断或结算回执丢失留下的。
	assistantTurnStaleAfter    = 2 * time.Hour
	assistantTurnSweepInterval = 5 * time.Minute
)

// SweepStaleAssistantTurns 结算超时仍为 open 的助手轮次。open 轮次会让会话一直显示运行中、不能归档或删除。
// 结算走正常的 Finalize：画布轮次按操作回执重建改动，仍可撤销；宿主之后恢复这一轮时会发现 Go 已关闭，
// 停掉官方任务并就地收尾。
func (s *Service) SweepStaleAssistantTurns(staleAfter time.Duration, limit int) (int, error) {
	if limit <= 0 {
		limit = 100
	}
	cutoff := time.Now().Add(-staleAfter)
	var rows []model.AssistantTurn
	if err := s.repo.DB().Select("turn_id", "created_at").
		Where("state = ? AND undone = ? AND created_at < ?", "open", false, cutoff).
		Order("created_at ASC").Limit(limit).Find(&rows).Error; err != nil {
		return 0, err
	}
	settled := 0
	for _, row := range rows {
		// SQLite 按存储文本比较时间，跨时区写入的行可能漏过过滤条件，这里按时间值再确认一次。
		if row.CreatedAt.After(cutoff) {
			continue
		}
		if err := s.FinalizeAssistantTurn(row.TurnID); err != nil {
			log.Printf("assistant_turn_sweep_failed turn=%q error_type=%T", row.TurnID, err)
			continue
		}
		settled++
	}
	if settled > 0 {
		log.Printf("assistant_turn_sweep settled=%d", settled)
	}
	return settled, nil
}
