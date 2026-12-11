# 302.AI Qwen Image Layered 接口字段

## 协议身份

- 插件 ID：`302-qwen-image-layered`。
- Provider ID：`302-qwen-image-layered`。
- 能力：`image`。
- 默认 Base URL：`https://api.302.ai`。
- 鉴权驱动：`bearer`。
- 创建：`POST /302/submit/qwen-image-layered`。
- 查询：`GET /302/submit/qwen-image-layered`。

## 配置字段

| 字段 | 类型 | 必填 | 含义 |
| --- | --- | --- | --- |
| `apiKey` | secret | 是 | API Key |

## 统一字段映射

| 统一字段 | 类型 | 必填 | 上游映射 | 说明 |
| --- | --- | --- | --- | --- |
| `model` | string | 是 | `fixed endpoint` | 填写 qwen-image-layered；只用于本地标识，不发送 model 字段。 |
| `images` | media[] | 是 | `image_url` | 恰好一张 Base64 图片 Data URL（data:image/<格式>;base64,...）；本地源图由宿主读取后内联提交，不要求公网 URL。 |
| `prompt` | string | 否 | `prompt` | 拆层指导，可留空，默认发送空字符串。 |
| `providerOptions` | object | 否 | `providerOptions.302-qwen-image-layered` | 该协议的参数命名空间。 |
| `num_layers` | integer | 否 | `providerOptions.302-qwen-image-layered.num_layers -> num_layers` | 请求图层数，默认 4；本地校验为正整数，上游未公开完整范围。与 imageCount 无关。 |
| `enable_safety_checker` | boolean | 否 | `providerOptions.302-qwen-image-layered.enable_safety_checker -> enable_safety_checker` | 安全检查，默认 true。 |

## 上游请求模板逐字段清单

下表由插件请求模板生成，覆盖 body、query、headers 和 multipart 文件声明中的每个字段。

| 上游位置 | 值或转换表达式 |
| --- | --- |
| `create.method` | `"POST"` |
| `create.path` | `"/302/submit/qwen-image-layered"` |
| `create.contentType` | `"application/json"` |
| `create.body.image_url` | `{"$trim":{"$ref":"request.images.0.dataUrl"}}` |
| `create.body.prompt` | `{"$ref":"request.prompt"}` |
| `create.body.num_layers` | `{"$coalesce":[{"$ref":"request.providerOptions.302-qwen-image-layered.num_layers"},4]}` |
| `create.body.enable_safety_checker` | `{"$coalesce":[{"$ref":"request.providerOptions.302-qwen-image-layered.enable_safety_checker"},true]}` |
| `create.body.output_format` | `"png"` |
| `poll.method` | `"GET"` |
| `poll.path` | `"/302/submit/qwen-image-layered"` |
| `poll.contentType` | `"application/json"` |
| `poll.query.request_id` | `{"$ref":"taskId"}` |

## Provider 扩展键

- `providerOptions.302-qwen-image-layered.enable_safety_checker`
- `providerOptions.302-qwen-image-layered.num_layers`

动态模型或工作流允许使用文档声明的完整 `parameters/input/extra_body` 对象；该对象是协议本身的开放 schema，不会被宿主裁剪。

## 响应映射逐字段清单

| 映射位置 | 上游路径或转换表达式 |
| --- | --- |
| `response.taskIdPaths[0]` | `"request_id"` |
| `response.status` | `{"$if":{"condition":{"$and":[{"$in":[{"$lower":{"$ref":"response.status"}},["completed","complete","succeeded","success","done"]]},{"$eq":[{"$len":{"$ref":"response.images"}},0]}]},"then":"processing","else":{"$coalesce":[{"$ref":"response.status"},"pending"]}}}` |
| `response.images` | `{"$map":{"from":{"$ref":"response.images"},"as":"image","in":{"url":{"$ref":"image.url"},"mimeType":{"$ref":"image.content_type"},"order":{"$ref":"imageIndex"}}}}` |
| `response.errorPaths[0]` | `"error"` |
| `response.errorPaths[1]` | `"error_type"` |
| `response.errorPaths[2]` | `"code"` |
| `response.messagePaths[0]` | `"error.message"` |
| `response.messagePaths[1]` | `"error"` |
| `response.messagePaths[2]` | `"message"` |
| `response.messagePaths[3]` | `"detail"` |
| `response.resultEphemeral` | `true` |

## 响应与错误

插件把上游 task/status/text/media/usage 映射为统一结果。临时媒体 URL 标记为 ephemeral，由宿主立即下载持久化。HTTP 错误、业务 code 和 error object 保持失败语义，不包装成成功。

## 兼容边界

专用拆层协议，固定 PNG，不发送普通生图的 model/n/size 或 fal 的 sync_mode。提交返回 request_id/IN_QUEUE；GET 用同一 request_id 查询并直接取回 images[]。复用通用队列状态归一化；成功响应可以没有 status，此时非空图层结果表示完成；只有完成标记而无图层时继续查询。公开文档未给完整执行中/失败响应，须首次联调核实。图层按上游数组顺序保留，未确认叠放方向；尺寸与透明度留给图层导入校验。未声明取消或独立 result 接口，不承诺远端停止或退款。输入使用 Base64 图片 Data URL，通过 image_url 字段提交；本地资源由宿主读取后内联，无需上传为公网 URL，不直接提交本地资源地址或 Blob URL。Base64 请求链路仍须真实上游联调验收。协议包不包含 PSD 页面自动拆层、上传图片或任务恢复。提交文档：https://doc.302.ai/394377711e0；查询文档：https://doc.302.ai/394377713e0。

<!-- VETRA_PLUGIN_MANIFEST_START -->
## Manifest 完整接口定义

以下 JSON 与插件包内实际 `manifest.json` 逐字段一致，覆盖插件身份、权限、配置、鉴权、参数、校验、创建、Agent、查询、取消、结果下载、响应和 Agent 响应映射。`documentation` 字段的值就是当前完整文档；为避免文档在自身内部无限递归，JSON 中仅用等义占位文本表示正文。

```json
{
  "apiVersion": "vetra.plugin/v2",
  "id": "302-qwen-image-layered",
  "name": "302.AI Qwen Image Layered",
  "version": "2.0.0",
  "author": "vetra Contributors",
  "description": "302.AI Qwen Image Layered 独立请求协议插件。",
  "documentation": "<当前插件的完整 documentation，由 README.md 与 docs/interface.md 拼接而成；为避免 JSON 递归，此处不重复展开正文。>",
  "permissions": [
    "generation.run",
    "media.read"
  ],
  "configuration": {
    "fields": [
      {
        "name": "apiKey",
        "type": "secret",
        "label": "API Key",
        "required": true
      }
    ]
  },
  "contributes": {
    "providers": [
      {
        "id": "302-qwen-image-layered",
        "label": "302.AI Qwen Image Layered",
        "capabilities": [
          "image"
        ],
        "scopes": [
          "admin.system-channel",
          "user.custom-channel",
          "canvas",
          "creation",
          "agent"
        ],
        "baseUrl": "https://api.302.ai",
        "requiresPublicMediaUrls": false,
        "mediaTransport": {
          "image": "inline"
        },
        "auth": {
          "type": "bearer",
          "field": "apiKey"
        },
        "parameters": [
          {
            "name": "model",
            "type": "string",
            "required": true,
            "mapping": "fixed endpoint",
            "description": "填写 qwen-image-layered；只用于本地标识，不发送 model 字段。"
          },
          {
            "name": "images",
            "type": "media[]",
            "required": true,
            "mapping": "image_url",
            "description": "恰好一张 Base64 图片 Data URL（data:image/<格式>;base64,...）；本地源图由宿主读取后内联提交，不要求公网 URL。"
          },
          {
            "name": "prompt",
            "type": "string",
            "required": false,
            "mapping": "prompt",
            "description": "拆层指导，可留空，默认发送空字符串。"
          },
          {
            "name": "providerOptions",
            "type": "object",
            "required": false,
            "mapping": "providerOptions.302-qwen-image-layered",
            "description": "该协议的参数命名空间。"
          },
          {
            "name": "num_layers",
            "type": "integer",
            "required": false,
            "mapping": "providerOptions.302-qwen-image-layered.num_layers -> num_layers",
            "description": "请求图层数，默认 4；本地校验为正整数，上游未公开完整范围。与 imageCount 无关。"
          },
          {
            "name": "enable_safety_checker",
            "type": "boolean",
            "required": false,
            "mapping": "providerOptions.302-qwen-image-layered.enable_safety_checker -> enable_safety_checker",
            "description": "安全检查，默认 true。"
          }
        ],
        "validations": [
          {
            "assert": {
              "$eq": [
                {
                  "$ref": "request.model"
                },
                "qwen-image-layered"
              ]
            },
            "message": "302 拆层协议的模型须填写 qwen-image-layered。"
          },
          {
            "assert": {
              "$and": [
                {
                  "$eq": [
                    {
                      "$len": {
                        "$ref": "request.images"
                      }
                    },
                    1
                  ]
                },
                {
                  "$eq": [
                    {
                      "$first": {
                        "$split": [
                          {
                            "$trim": {
                              "$ref": "request.images.0.dataUrl"
                            }
                          },
                          "/"
                        ]
                      }
                    },
                    "data:image"
                  ]
                },
                {
                  "$eq": [
                    {
                      "$len": {
                        "$split": [
                          {
                            "$trim": {
                              "$ref": "request.images.0.dataUrl"
                            }
                          },
                          ";base64,"
                        ]
                      }
                    },
                    2
                  ]
                },
                {
                  "$at": [
                    {
                      "$split": [
                        {
                          "$trim": {
                            "$ref": "request.images.0.dataUrl"
                          }
                        },
                        ";base64,"
                      ]
                    },
                    1
                  ]
                }
              ]
            },
            "message": "302 拆层需要恰好一张 Base64 图片 Data URL。"
          },
          {
            "assert": {
              "$and": [
                {
                  "$gte": [
                    {
                      "$coalesce": [
                        {
                          "$ref": "request.providerOptions.302-qwen-image-layered.num_layers"
                        },
                        4
                      ]
                    },
                    1
                  ]
                },
                {
                  "$eq": [
                    {
                      "$coalesce": [
                        {
                          "$ref": "request.providerOptions.302-qwen-image-layered.num_layers"
                        },
                        4
                      ]
                    },
                    {
                      "$toInt": {
                        "$coalesce": [
                          {
                            "$ref": "request.providerOptions.302-qwen-image-layered.num_layers"
                          },
                          4
                        ]
                      }
                    }
                  ]
                }
              ]
            },
            "message": "请求图层数必须为正整数。"
          },
          {
            "assert": {
              "$in": [
                {
                  "$coalesce": [
                    {
                      "$ref": "request.providerOptions.302-qwen-image-layered.enable_safety_checker"
                    },
                    true
                  ]
                },
                [
                  true,
                  false
                ]
              ]
            },
            "message": "安全检查开关必须为布尔值。"
          }
        ],
        "create": {
          "method": "POST",
          "path": "/302/submit/qwen-image-layered",
          "contentType": "application/json",
          "body": {
            "image_url": {
              "$trim": {
                "$ref": "request.images.0.dataUrl"
              }
            },
            "prompt": {
              "$ref": "request.prompt"
            },
            "num_layers": {
              "$coalesce": [
                {
                  "$ref": "request.providerOptions.302-qwen-image-layered.num_layers"
                },
                4
              ]
            },
            "enable_safety_checker": {
              "$coalesce": [
                {
                  "$ref": "request.providerOptions.302-qwen-image-layered.enable_safety_checker"
                },
                true
              ]
            },
            "output_format": "png"
          },
          "originPath": true
        },
        "poll": {
          "method": "GET",
          "path": "/302/submit/qwen-image-layered",
          "originPath": true,
          "query": {
            "request_id": {
              "$ref": "taskId"
            }
          }
        },
        "response": {
          "taskIdPaths": [
            "request_id"
          ],
          "status": {
            "$if": {
              "condition": {
                "$and": [
                  {
                    "$in": [
                      {
                        "$lower": {
                          "$ref": "response.status"
                        }
                      },
                      [
                        "completed",
                        "complete",
                        "succeeded",
                        "success",
                        "done"
                      ]
                    ]
                  },
                  {
                    "$eq": [
                      {
                        "$len": {
                          "$ref": "response.images"
                        }
                      },
                      0
                    ]
                  }
                ]
              },
              "then": "processing",
              "else": {
                "$coalesce": [
                  {
                    "$ref": "response.status"
                  },
                  "pending"
                ]
              }
            }
          },
          "images": {
            "$map": {
              "from": {
                "$ref": "response.images"
              },
              "as": "image",
              "in": {
                "url": {
                  "$ref": "image.url"
                },
                "mimeType": {
                  "$ref": "image.content_type"
                },
                "order": {
                  "$ref": "imageIndex"
                }
              }
            }
          },
          "errorPaths": [
            "error",
            "error_type",
            "code"
          ],
          "messagePaths": [
            "error.message",
            "error",
            "message",
            "detail"
          ],
          "resultEphemeral": true
        }
      }
    ]
  }
}
```
<!-- VETRA_PLUGIN_MANIFEST_END -->
