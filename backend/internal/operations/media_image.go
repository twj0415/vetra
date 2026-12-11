package operations

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"image"
	"image/draw"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"math"
	"os"
)

type MediaImageCrop struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}

func (c MediaImageCrop) valid() bool {
	for _, value := range []float64{c.X, c.Y, c.Width, c.Height} {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return false
		}
	}
	return c.X >= 0 && c.Y >= 0 && c.X < 1 && c.Y < 1 && c.Width > 0 && c.Height > 0 && c.X+c.Width <= 1 && c.Y+c.Height <= 1
}

type MediaImageRead struct {
	View           string          `json:"view"`
	Width          int             `json:"width"`
	Height         int             `json:"height"`
	OriginalWidth  int             `json:"originalWidth"`
	OriginalHeight int             `json:"originalHeight"`
	Crop           *MediaImageCrop `json:"crop,omitempty"`
}

const mediaImageCropSchema = `{"type":"object","description":"仅用于图片 frames 检查。按原始像素读取局部，不缩小分辨率；坐标相对原图，从左上角起，x/y/width/height 均为0到1的比例，范围必须完整位于图内。用于小字、纹理及长图分区。","properties":{"x":{"type":"number","minimum":0,"maximum":1},"y":{"type":"number","minimum":0,"maximum":1},"width":{"type":"number","exclusiveMinimum":0,"maximum":1},"height":{"type":"number","exclusiveMinimum":0,"maximum":1}},"required":["x","y","width","height"],"additionalProperties":false}`

// Preserve the original still image bytes for ordinary reads. Crops are decoded
// locally so the requested source-pixel region can be returned without ffmpeg.
func inspectStillImage(input, operation string, args mediaArgs, resourceID, version string) (*MediaResult, bool, error) {
	file, err := os.Open(input)
	if err != nil {
		return nil, true, PreconditionFailed("media_read_failed", "图片读取失败，请重新选择素材", nil)
	}
	defer file.Close()
	config, format, err := image.DecodeConfig(io.LimitReader(file, 2<<20))
	if errors.Is(err, image.ErrFormat) {
		return nil, false, nil
	}
	if err != nil {
		return nil, true, PreconditionFailed("media_image_invalid", "图片内容无法解码，请重新选择素材", nil)
	}
	if config.Width <= 0 || config.Height <= 0 {
		return nil, true, PreconditionFailed("media_image_invalid", "图片内容无法解码，请重新选择素材", nil)
	}
	if operation == "media.check" || args.StartMs != 0 || args.EndMs != 0 || (args.Mode != "" && args.Mode != "frames") {
		return nil, true, InvalidArg("invalid_media_interval", "图片仅支持 overview 或零区间的 frames 检查")
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return nil, true, PreconditionFailed("media_read_failed", "图片读取失败，请重新选择素材", nil)
	}
	info := &MediaImageRead{View: "original", Width: config.Width, Height: config.Height, OriginalWidth: config.Width, OriginalHeight: config.Height}
	source := MediaSource{CanvasID: args.CanvasID, ConversationID: args.ConversationID, NodeID: args.NodeID, AssetID: args.AssetID, ResourceID: resourceID, Version: version}
	result := &MediaResult{Source: source, HasVideo: true, Image: info}
	var data []byte
	mime := "image/" + format
	if args.ImageCrop == nil && (format == "png" || format == "jpeg") {
		data, err = io.ReadAll(file)
		if err != nil {
			return nil, true, PreconditionFailed("media_read_failed", "图片读取失败，请重新选择素材", nil)
		}
	}
	if args.ImageCrop != nil || data == nil {
		if _, err := file.Seek(0, io.SeekStart); err != nil {
			return nil, true, PreconditionFailed("media_read_failed", "图片读取失败，请重新选择素材", nil)
		}
		decoded, _, err := image.Decode(file)
		if err != nil {
			return nil, true, PreconditionFailed("media_image_invalid", "图片内容无法解码，请重新选择素材", nil)
		}
		if crop := args.ImageCrop; crop != nil {
			bounds := decoded.Bounds()
			left, top := int(math.Floor(float64(config.Width)*crop.X)), int(math.Floor(float64(config.Height)*crop.Y))
			right, bottom := int(math.Ceil(float64(config.Width)*(crop.X+crop.Width))), int(math.Ceil(float64(config.Height)*(crop.Y+crop.Height)))
			info.Width, info.Height = right-left, bottom-top
			region := image.NewNRGBA(image.Rect(0, 0, info.Width, info.Height))
			draw.Draw(region, region.Bounds(), decoded, image.Pt(bounds.Min.X+left, bounds.Min.Y+top), draw.Src)
			decoded = region
			info.View, info.Crop = "crop", crop
		}
		var output bytes.Buffer
		if err := png.Encode(&output, decoded); err != nil {
			return nil, true, PreconditionFailed("media_processing_failed", "图片处理失败，请重新选择素材", nil)
		}
		data, mime = output.Bytes(), "image/png"
	}
	hash := sha256.Sum256(data)
	result.Content = []MediaPart{{Type: "image", MimeType: mime, Data: base64.StdEncoding.EncodeToString(data), SHA256: hex.EncodeToString(hash[:]), Source: source}}
	return result, true, nil
}
