package taskdelivery

import (
	"sort"

	"infinite-canvas/backend/internal/model"
	localtask "infinite-canvas/backend/internal/task"
)

type Projection struct {
	Outputs     []localtask.CanonicalOutput
	ResultState string
	Err         error
}

func Project(task model.Task, stored []localtask.CanonicalOutput, loadErr error, failedRetryBlocked bool) Projection {
	parsed, _ := localtask.InspectResultJSON(task.ResultJSON, task.Type)
	if loadErr != nil {
		outputs := parsed
		if len(outputs) == 0 {
			outputs = []localtask.CanonicalOutput{{OutputIndex: 0, MediaType: "image"}}
		}
		removed := map[int]localtask.CanonicalOutput{}
		for _, output := range stored {
			if output.Removed {
				removed[output.OutputIndex] = output
			}
		}
		for i := range outputs {
			if output, ok := removed[outputs[i].OutputIndex]; ok {
				outputs[i] = localtask.BindOutput(output, task.ID, localtask.OutputBinding(task, output.OutputIndex))
				delete(removed, output.OutputIndex)
				continue
			}
			outputs[i].MaterializedAssetID = ""
			outputs[i].MaterializationErrorCode = localtask.MaterializeErrorDeliveryUnreadable
			outputs[i] = localtask.BindOutput(outputs[i], task.ID, localtask.OutputBinding(task, outputs[i].OutputIndex))
		}
		for _, output := range removed {
			outputs = append(outputs, localtask.BindOutput(output, task.ID, localtask.OutputBinding(task, output.OutputIndex)))
		}
		sort.Slice(outputs, func(i, j int) bool { return outputs[i].OutputIndex < outputs[j].OutputIndex })
		return Projection{Outputs: outputs, ResultState: localtask.ResultStateFailedRetryable, Err: loadErr}
	}
	if len(parsed) == 0 {
		parsed = stored
	}
	byIndex := map[int]localtask.CanonicalOutput{}
	for _, output := range stored {
		byIndex[output.OutputIndex] = output
	}
	merged := make([]localtask.CanonicalOutput, 0, len(parsed))
	for _, output := range parsed {
		if got, ok := byIndex[output.OutputIndex]; ok {
			output = got
		}
		if !output.Removed && output.MaterializedAssetID == "" && (task.Stage == "delivery_paused" || task.Stage == "delivery_timed_out") {
			output.MaterializationErrorCode = task.Stage
		}
		merged = append(merged, localtask.BindOutput(output, task.ID, localtask.OutputBinding(task, output.OutputIndex)))
	}
	return Projection{
		Outputs:     merged,
		ResultState: localtask.ResultState(task.Status, merged, failedRetryBlocked),
	}
}

func DecodeStoredOutputs(results []model.Result) ([]localtask.CanonicalOutput, error) {
	return localtask.DecodeOutputResults(results)
}

func DecodeStoredOutputsByTask(results []model.Result) (map[string][]localtask.CanonicalOutput, map[string]error) {
	byTask := map[string][]localtask.CanonicalOutput{}
	errs := map[string]error{}
	grouped := map[string][]model.Result{}
	for _, result := range results {
		grouped[result.TaskID] = append(grouped[result.TaskID], result)
	}
	for taskID, rows := range grouped {
		outputs, err := localtask.DecodeOutputResults(rows)
		byTask[taskID] = outputs
		if err != nil {
			errs[taskID] = err
		}
	}
	return byTask, errs
}
