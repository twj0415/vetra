# xAI Grok Images

## 在 Vetra 选择图片模型

渠道填 xAI 服务地址，将 Bearer 密钥保存到渠道设置。模型栏使用该账户已启用的图片模型，再在生成面板填写提示词、比例和质量。

{{OPERATIONS}}

{{PARAMETERS}}

## 看懂请求和结果

声明式协议插件将 `aspectRatio` 映射为 `aspect_ratio`，将 `resolution` 或 `quality` 映射为 `resolution`。空值由上游决定。参考图取第一张符合角色要求的图片，写入 `image.url`。请求的 `n` 取画布配置的正数张数或默认值 1。

```json
{
  "model": "YOUR_GROK_IMAGE_MODEL",
  "prompt": "窗边的陶瓷台灯，保留原图的侧面轮廓",
  "aspect_ratio": "1:1",
  "resolution": "2k",
  "image": { "url": "https://example.com/reference.png" }
}
```

文生图省略 `image`。Vetra 从 `data[]` 读取 `url`、`b64_json` 或 `data`，将可用结果保存为作品素材。若任务报错，可先确认模型权限、比例与分辨率组合，以及参考图能否被渠道读取。

{{CONTRACT}}

[xAI 图片接口指南](https://docs.x.ai/docs/guides/image-generation) · [xAI 接口参考](https://docs.x.ai/docs/api-reference)
