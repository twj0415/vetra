package editing

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

// Compile turns a timeline snapshot into a versioned semantic render plan.
// sources may be nil for native compilation (source IDs come from resource:
// keys). When sources is non-nil, every visible video/audio/image clip must
// match an opaque source id; native paths are never accepted.
func Compile(project Project, sources []SourceMeta, opts Options) (*Plan, error) {
	opts, err := NormalizeOptions(opts)
	if err != nil {
		return nil, err
	}
	if err := validateProject(project); err != nil {
		return nil, err
	}
	sourceIndex, sourcesProvided, err := indexSources(sources)
	if err != nil {
		return nil, err
	}
	plan := &Plan{
		Version: PlanVersion,
		Output: Output{
			Width:         opts.Width,
			Height:        opts.Height,
			FPS:           opts.FPS,
			SampleRate:    opts.SampleRate,
			BurnSubtitles: *opts.BurnSubtitles,
		},
	}
	tracks := make(map[string]Track, len(project.Tracks))
	for _, track := range project.Tracks {
		tracks[track.ID] = track
	}
	media := timelineSources{index: sourceIndex, provided: sourcesProvided}
	visual, end, err := collectTimelineClips(plan, project, tracks, media)
	if err != nil {
		return plan, err
	}
	sortTimelineClips(visual, plan)
	if err := compileVisualTrack(plan, visual, end, tracks, media); err != nil {
		return plan, err
	}
	if plan.Output.BurnSubtitles {
		plan.SubtitleSRT = buildSubtitleSRT(plan.Subtitles)
	} else {
		plan.Subtitles = nil
	}
	if !plan.HasMedia() {
		return plan, ErrNoMedia
	}
	return plan, nil
}

func collectTimelineClips(plan *Plan, project Project, tracks map[string]Track, media timelineSources) ([]Clip, int64, error) {
	end := project.DurationMs
	var visual []Clip
	for _, clip := range project.Clips {
		track, hasTrack := tracks[clip.TrackID]
		if len(tracks) > 0 {
			if !hasTrack {
				return nil, 0, fmt.Errorf("%w：%s", ErrUnknownTrack, clip.TrackID)
			}
			if track.Visible != nil && !*track.Visible {
				continue
			}
		}
		if clip.StartMs < 0 || clip.SourceStartMs < 0 || clip.FadeInMs < 0 || clip.FadeOutMs < 0 {
			return nil, 0, ErrNegativeTime
		}
		if clip.Volume < 0 {
			return nil, 0, fmt.Errorf("%w：%s", ErrInvalidVolume, clipLabel(clip))
		}
		clipEnd, err := addDuration(clip.StartMs, clip.DurationMs)
		if err != nil {
			return nil, 0, fmt.Errorf("%w：%s", err, clipLabel(clip))
		}
		if clip.DurationMs > 0 && clipEnd > end {
			end = clipEnd
		}
		if clip.DurationMs == 0 && (clip.Kind == KindAudio || clip.Kind == KindVideo || clip.Kind == KindImage || clip.Kind == KindSubtitle) {
			return nil, 0, fmt.Errorf("%w：%s", ErrInvalidClip, clip.ID)
		}
		switch clip.Kind {
		case KindAudio:
			sourceID, source, err := media.resolve(clip)
			if err != nil {
				return nil, 0, err
			}
			if source.HasAudio != nil && !*source.HasAudio {
				return nil, 0, ErrMissingAudioTrack
			}
			plan.Audio = append(plan.Audio, AudioClip{
				ClipID:        clip.ID,
				SourceID:      sourceID,
				StartMs:       clip.StartMs,
				DurationMs:    clip.DurationMs,
				SourceStartMs: clip.SourceStartMs,
				Volume:        clip.Volume,
				FadeInMs:      clip.FadeInMs,
				FadeOutMs:     clip.FadeOutMs,
				Muted:         track.Muted,
			})
		case KindVideo, KindImage:
			visual = append(visual, clip)
		case KindSubtitle:
			text := strings.TrimSpace(clip.Text)
			if text == "" {
				return nil, 0, fmt.Errorf("%w：%s", ErrInvalidClip, clip.ID)
			}
			plan.Subtitles = append(plan.Subtitles, Subtitle{
				ClipID:     clip.ID,
				StartMs:    clip.StartMs,
				DurationMs: clip.DurationMs,
				Text:       text,
			})
		default:
			return nil, 0, fmt.Errorf("%w：%s", ErrUnsupportedKind, clip.Kind)
		}
	}
	return visual, end, nil
}

func sortTimelineClips(visual []Clip, plan *Plan) {
	sort.SliceStable(visual, func(i, j int) bool {
		if visual[i].StartMs == visual[j].StartMs {
			return visual[i].ID < visual[j].ID
		}
		return visual[i].StartMs < visual[j].StartMs
	})
	sort.SliceStable(plan.Audio, func(i, j int) bool {
		if plan.Audio[i].StartMs == plan.Audio[j].StartMs {
			return plan.Audio[i].ClipID < plan.Audio[j].ClipID
		}
		return plan.Audio[i].StartMs < plan.Audio[j].StartMs
	})
	sort.SliceStable(plan.Subtitles, func(i, j int) bool {
		if plan.Subtitles[i].StartMs == plan.Subtitles[j].StartMs {
			return plan.Subtitles[i].ClipID < plan.Subtitles[j].ClipID
		}
		return plan.Subtitles[i].StartMs < plan.Subtitles[j].StartMs
	})
}

func compileVisualTrack(plan *Plan, clips []Clip, end int64, tracks map[string]Track, media timelineSources) error {
	cursor := int64(0)
	for _, clip := range clips {
		if clip.StartMs < cursor {
			return ErrOverlap
		}
		if gap := clip.StartMs - cursor; gap > 0 {
			plan.Segments = append(plan.Segments, gapSegment(cursor, gap))
		}
		sourceID, source, err := media.resolve(clip)
		if err != nil {
			return err
		}
		trackMuted := tracks[clip.TrackID].Muted
		if clip.Kind == KindVideo && source.HasVideo != nil && !*source.HasVideo {
			return fmt.Errorf("%w：%s", ErrMissingVideoTrack, clipLabel(clip))
		}
		hasAudio := clip.Kind == KindVideo && !trackMuted && (source.HasAudio == nil || *source.HasAudio)
		plan.Segments = append(plan.Segments, Segment{
			Kind:          clip.Kind,
			ClipID:        clip.ID,
			SourceID:      sourceID,
			StartMs:       clip.StartMs,
			DurationMs:    clip.DurationMs,
			SourceStartMs: clip.SourceStartMs,
			Volume:        clip.Volume,
			FadeInMs:      clip.FadeInMs,
			FadeOutMs:     clip.FadeOutMs,
			Muted:         trackMuted,
			HasAudio:      hasAudio,
		})
		// The clip passed addDuration when it was collected.
		cursor = clip.StartMs + clip.DurationMs
	}
	if end > cursor {
		plan.Segments = append(plan.Segments, gapSegment(cursor, end-cursor))
	}
	// The emitted segments are contiguous from zero through the timeline end.
	plan.DurationMs = end
	return nil
}

func gapSegment(startMs, durationMs int64) Segment {
	return Segment{Kind: KindGap, StartMs: startMs, DurationMs: durationMs, Volume: 1}
}

func indexSources(sources []SourceMeta) (map[string]SourceMeta, bool, error) {
	if sources == nil {
		return nil, false, nil
	}
	index := make(map[string]SourceMeta, len(sources))
	for _, source := range sources {
		id := strings.TrimSpace(source.ID)
		if id == "" {
			return nil, true, ErrInvalidID
		}
		if _, exists := index[id]; exists {
			return nil, true, fmt.Errorf("%w：%s", ErrDuplicateID, id)
		}
		index[id] = source
	}
	return index, true, nil
}

func validateProject(project Project) error {
	if project.Version != ProjectVersion {
		return ErrUnsupportedVersion
	}
	if project.DurationMs < 0 {
		return ErrNegativeTime
	}
	if project.DurationMs > MaxDurationMs {
		return ErrInvalidDuration
	}
	trackIDs := map[string]struct{}{}
	for _, track := range project.Tracks {
		id := strings.TrimSpace(track.ID)
		if id == "" {
			return ErrInvalidID
		}
		if _, exists := trackIDs[id]; exists {
			return fmt.Errorf("%w：%s", ErrDuplicateID, id)
		}
		trackIDs[id] = struct{}{}
	}
	clipIDs := map[string]struct{}{}
	for _, clip := range project.Clips {
		id := strings.TrimSpace(clip.ID)
		if id == "" {
			return ErrInvalidID
		}
		if _, exists := clipIDs[id]; exists {
			return fmt.Errorf("%w：%s", ErrDuplicateID, id)
		}
		clipIDs[id] = struct{}{}
	}
	return nil
}

func addDuration(startMs, durationMs int64) (int64, error) {
	if startMs < 0 || durationMs < 0 {
		return 0, ErrNegativeTime
	}
	if startMs > MaxDurationMs || durationMs > MaxDurationMs {
		return 0, ErrInvalidDuration
	}
	if durationMs > math.MaxInt64-startMs {
		return 0, ErrInvalidDuration
	}
	sum := startMs + durationMs
	if sum > MaxDurationMs {
		return 0, ErrInvalidDuration
	}
	return sum, nil
}

type timelineSources struct {
	index    map[string]SourceMeta
	provided bool
}

func (sources timelineSources) resolve(clip Clip) (string, SourceMeta, error) {
	id, source, err := resolveSource(clip, sources.index, sources.provided)
	if err != nil {
		return "", SourceMeta{}, err
	}
	if err := validateSourceTiming(clip, source, sources.provided); err != nil {
		return "", SourceMeta{}, err
	}
	return id, source, nil
}

func resolveSource(clip Clip, index map[string]SourceMeta, sourcesProvided bool) (string, SourceMeta, error) {
	candidates := clipSourceCandidates(clip)
	if sourcesProvided {
		for _, id := range candidates {
			if source, ok := index[id]; ok {
				return id, source, nil
			}
		}
		return "", SourceMeta{}, fmt.Errorf("%w：%s", ErrMissingSource, clipLabel(clip))
	}
	if id, ok := MediaResourceID(clip); ok {
		return id, SourceMeta{ID: id}, nil
	}
	return "", SourceMeta{}, fmt.Errorf("%w：%s", ErrMissingMediaRef, clip.ID)
}

func clipSourceCandidates(clip Clip) []string {
	var ids []string
	if node := strings.TrimSpace(clip.NodeID); node != "" {
		ids = append(ids, node)
	}
	if id, ok := MediaResourceID(clip); ok {
		ids = append(ids, id, "resource:"+id)
	}
	if clip.DirectMedia != nil {
		if id := strings.TrimSpace(clip.DirectMedia.ID); id != "" {
			ids = append(ids, id)
		}
	}
	return ids
}

func validateSourceTiming(clip Clip, source SourceMeta, sourcesProvided bool) error {
	if clip.DurationMs <= 0 {
		return fmt.Errorf("%w：%s", ErrInvalidClip, clip.ID)
	}
	if !sourcesProvided || source.DurationMs <= 0 || clip.Kind == KindImage {
		return nil
	}
	if clip.SourceStartMs+clip.DurationMs > source.DurationMs+DurationToleranceMs {
		return fmt.Errorf("%w：%s", ErrInsufficientDuration, clipLabel(clip))
	}
	return nil
}

func clipLabel(clip Clip) string {
	if strings.TrimSpace(clip.ID) != "" {
		return clip.ID
	}
	if strings.TrimSpace(clip.NodeID) != "" {
		return clip.NodeID
	}
	return "clip"
}
