# 统一工作区、插件与现有功能清单

状态：按统一工作区实现更新。与 [底座设计](agent-foundation-design.md)、[落地计划](agent-foundation-rollout.md) 配套；逐项归属用于维护实现，不构成功能模式或额外授权。

## 1. 已确定的产品决策

1. 全部已有功能共存，保留一套官方 Pi Durable 执行循环；Go 管插件状态、业务授权和回执。
2. 删除 design/drama/general 创作模式、设置入口、API、状态存储和执行过滤，不保留固定 general 的兼容外壳。
3. 展示名称、欢迎语、输入提示集中在 `web/src/constants/creative-copy.ts`。节点、工具和权限沿用各自的业务配置。
4. 内置节点和工具沿用现有注册表；专业插件继续沿用 .vetra-plugin 安装、依赖、启停和受管技能生命周期。
5. 技能按用户常用、明确引用和当前任务加载，不把全部技能正文塞入每一轮。
6. text/image/video 生成方式、simple/professional 界面复杂度和 read-only/canvas/full-access 权限保留各自含义。
7. 数据库 v27 清除旧模式表与字段，保留作品、节点、任务、技能正文及历史回合；不按创作方向重写数据。

## 2. 实现单元与职责

| 单元 | 统一工作区中的职责 | 仍生效的限制 |
| --- | --- | --- |
| 宿主基础 | 身份、设置、画布几何、版本、素材、任务、对话、插件和技能管理 | 所有权、入口权限、CAS、参数校验 |
| 内容与视觉 | 文本、图片、绘图、SVG/HTML、图表、对比、调色、批量表 | 真实实现、安全渲染和模型能力 |
| 媒体 | 视频、音频、截帧、分离、裁剪、字幕、合并、时间线 | 插件有效状态、任务预算、明确生成确认 |
| 作品创作 | 章节、角色、分镜、导演台与项目生产 | 真实作品绑定和领域数据合同 |
| 可选扩展 | 审美批改、全景、深度等 | 实际安装、依赖满足、可用实现 |

功能归属只确定代码维护边界。共享功能不再由创作模式决定是否可用，未完成入口仍保持开发中。

## 3. 全部内置节点逐项归属

盘点范围：`web/src/types/canvas.ts` 的 CanvasNodeType 共 19 项；定义见 `node-registry/definitions/builtin-nodes.tsx`，渲染见 `canvas-node-content.tsx` 与 `pages/canvas/project.tsx`。保留已有 type/metadata/schema，不为改归属批量改节点类型。

| 现有 type | 当前证据与限制 | 维护归属与实际限制 | 实施动作 |
| --- | --- | --- | --- |
| text | 文本注册、渲染与编辑入口存在 | 共享内容，统一工作区 | 保留实现；专业名称不能覆盖用户节点名称 |
| image | 图片展示、引用、生成和素材入口存在 | 共享内容，统一工作区 | 生成仍走原任务；专业图片操作另行授权 |
| drawing | 绘图及预览读取入口存在 | 共享内容，统一工作区 | 复用绘图领域，不宣称完整设计排版能力 |
| markdown | 独立渲染器存在，不在手写主添加菜单中 | 共享内容，统一工作区 | 统一菜单/搜索可发现策略；渲染不等于已有独立文档编辑器 |
| skill | 技能库插入，不在添加节点网格；有快照内容 | 宿主技能引用，统一工作区 | 引用关系与历史快照保留；节点正文不是工具授权 |
| config | 连线时创建、可选择生成模式，不是普通参考素材 | 宿主生成配置，统一工作区 | 仅随允许的生成行为创建，仍校验模型与上游输入 |
| video | 播放、预览与生成入口存在 | 共享媒体，统一工作区 | 基础媒体保留；剪辑命令与节点类型分别筛选 |
| audio | 音频展示与生成关联存在；simple 模式菜单隐藏 | 共享媒体，统一工作区 | 保留复杂度条件，不把音频锁成短剧专属 |
| svg | SVG 独立渲染器存在 | 共享视觉，统一工作区 | 受现有安全渲染约束；不是矢量路径编辑器 |
| html | HTML/隔离 frame 渲染实现存在 | 共享视觉，统一工作区 | 保留隔离和安全限制，不能通过 HTML 调宿主写操作 |
| compare | 对比渲染器存在 | 共享视觉，统一工作区 | 复用同一类型与来源引用 |
| chart | 图表渲染器存在 | 共享视觉，统一工作区 | 只承诺已实现的数据展示，不推断高级编辑 |
| colorgrade | 调色渲染器与图片输入合同存在 | 共享视觉，统一工作区 | 复用图像资源链，不作为短剧独占功能 |
| batch-table | 有批量创作表组件、创建入口与页面渲染 | 共享视觉/批量，统一工作区 | 批量任务仍逐项校验、预算、幂等与回执 |
| panorama | 全景渲染器存在 | 可选空间/媒体扩展，统一工作区 | 依真实预览、生成、深度操作分别声明，不自动开放全部 |
| script | 分镜脚本组件及服务端行操作存在；创建入口标“正在开发” | 短剧专业；短剧/通用 | 不因有后端工具解除未发布限制；已有数据维护单独授权 |
| director | 枚举/定义、节点面板和导演工作台实现存在；菜单 director 打开工作台 | 短剧专业；短剧/通用 | 区分“打开工作台命令”与“director 节点”，避免重复注册或重复创建 |
| frame | 注册/列表叫“背板”，主菜单叫“逐帧拉片”且该入口标开发中；独立的文件夹、引用组、分镜组操作均会创建 frame | 共享视觉容器，统一工作区，含分镜组 | 按命令分别控制：保留文件夹/引用组，分镜组可用；“逐帧拉片”继续禁用。未来拉片用独立贡献 ID，不改旧 frame 数据 |
| media-conversion | 枚举与扩展常量相同字符串；有组件，但主菜单“智能剪辑”仍开发中 | 可选共享转换扩展，默认保持禁用创建 | 不能既由 builtin 又由插件抢占该 ID；明确唯一 owner，验收后再开放 |

注册表的 showInCreateMenu 不等于主菜单已经可达。实施时统一主菜单、搜索、右键与插件动态入口，先保留现有 defaultVisible/复杂度偏好，再应用专业与真实可用性过滤；不能从注册表自动放开开发中类型。

其他已发现的扩展：

| 项目 | 代码证据 | 归属与交付边界 |
| --- | --- | --- |
| ai-art-critique | `lib/art-critique/`、`nodes/ai-art-critique-node.tsx` 与菜单动态插件逻辑 | 可选审美批改，设计/短剧/通用可引用；复用插件状态和宿主执行接口，不当成基础必需 |
| 分层导出 PSD | 当前工作区 `components/image-layers/`、`services/image-layers/` 有未提交实现 | 设计可选能力；只登记候选，不覆盖用户改动，不声称已验收，更不等同完整图层编辑器 |
| 未知第三方节点 | 现有声明式 renderer 可展示 schema 字段；sandbox renderer 显示“等待隔离运行时” | 保留原数据与只读占位；不能宣传现阶段能下载安装任意 React 编辑器 |

## 4. 添加菜单与所有工具栏入口

证据：`tool-registry/definitions/` 的 add-node-menu、main-toolbar、selection-toolbar、node-hover 四个文件。命令名和 nodeType 各自稳定，不混为一个 ID。

### 4.1 非节点添加入口

| 当前命令 ID | 归属 | 处理 |
| --- | --- | --- |
| style | 共享视觉，统一工作区 | “项目画风”改为配置文案可覆盖的风格入口；专业参数由实际面板提供，不另存重复设置 |
| folder | 宿主容器，统一工作区 | 是现有文件夹交互，不编造新的 CanvasNodeType.Folder |
| workflow | 共享工作流，统一工作区 | 保留插件/工作流依赖与 simple 条件；工作流内部每个操作仍检查能力，不能成为绕过入口 |
| upload | 宿主资源导入 | 文件类型、资源归属和当前支持类型继续校验 |
| project-character | 短剧角色入口 | 画布关联作品时开放，通用素材入口继续共用 |
| generation-history / assets | 宿主历史与素材 | 当前项目条件继续生效；不随专业复制资源仓库 |
| director | 短剧工作台命令 | 与第 3 节 director 节点分别声明、复用同一专业贡献 |

### 4.2 主工具栏完整归类

| 当前 ID | 归属与规则 |
| --- | --- |
| tool-appearance、tool-canvas-mode、tool-undo、tool-redo、tool-add、tool-settings、tool-shortcuts | 宿主统一工作区共用；其中 box-select/move 是交互选项，不是两个专业功能 |
| tool-assets、tool-generation-history | 共用资源/任务入口；当前 tool-assets 调用 onOpenMyAssets，继续共用 |
| tool-portrait-studio | 当前调用 onOpenProjectCharacters，实际依赖角色面板，首期按短剧/通用归类并保留默认隐藏；后续拆出独立人像变换服务后，设计再引用共享部分，不能仅按“造型室”标签归共享 |
| tool-delete、tool-clear | 宿主内容管理；清空/删除保留现有确认、引用与权限规则，不因停用插件让旧数据无法删除 |

### 4.3 多选工具栏完整归类

| 当前 ID / ID 组 | 归属与规则 |
| --- | --- |
| selection-ask-assistant | 共用；交接选区来源，不扩张当前助手权限 |
| selection-align-left/center-x/right/top/center-y/bottom | 共享画布几何，统一工作区 |
| selection-distribute-x/y、selection-arrange-row/column/grid/flow | 共享画布布局，统一工作区；画布节点对齐不等于设计文档内部排版 |
| selection-create-reference-group、selection-batch-connect | 共用引用与连线，目标类型/输入合同照常校验 |
| selection-create-storyboard | 短剧专业；短剧/通用且满足选区条件 |
| selection-merge-videos | 共享媒体制作；短剧/通用按真实实现开放，目标归属和付费/本地渲染规则分别检查 |

### 4.4 节点悬浮工具栏完整归类

| 当前 ID / ID 组 | 归属与规则 |
| --- | --- |
| info、delete、saveAsset、download、node-lock | 共用查看/管理；旧节点不允许专业执行时也保留安全维护路径 |
| retry | 不是简单重发按钮：恢复原结果可按任务回执进行；新生成必须重新满足实际实现、参数与费用规则 |
| edit、editText、decreaseFont、increaseFont | 共用编辑；edit 内若进入专业编辑器必须继续查贡献 ID，不用笼统 edit 绕过专业边界 |
| generateImage、config | 共用生成入口；工具可见不代表已批准生成，仍走原入口交互 |
| uploadImage、uploadVideo、uploadAudio | 共用资源替换；保留已有节点类型/媒体就绪条件 |
| extractFrames、extractAudio、trimRegenerate、cropVideo | 共享媒体制作；短剧/通用；trimRegenerate 涉及重新生成时必须走生成确认，不能按本地裁剪放行 |
| subtitles、timeline | 共享媒体制作；短剧/通用；当前 timeline 仅按 hasAudio 开放，不能因配置声明就宣传视频剪辑入口已全面就绪 |
| depthCapture | 可选空间/深度能力；依赖满足且实现可用，真实执行/资源/渠道条件不变 |

不在这四个定义文件内的图片工具、弹窗、侧面板和快捷键仍须按相同贡献 ID 归类。专项验收覆盖 prompt、mask、crop、split、upscale、angle、camera、lighting、emotion 等现有对话框及其实际调用方；通用图片变换归共享视觉，角色表演/导演约束归短剧，空间/深度归可选扩展。不能仅因按钮标题叫“镜头”就给全部相机操作短剧独占。

### 4.5 图片专用工具补充清单

`components/canvas/canvas-image-toolbar-tools.tsx` 另有独立定义，统一沿用原发布状态和权限检查：

| 当前 ID | 归属与限制 |
| --- | --- |
| copyPrompt、replace、resize、view | 共用查看/替换/几何；保留用户权限、原图比例和现有条件 |
| reversePrompt、annotation、maskEdit、crop、split、upscale | 共享视觉，统一工作区；本地与模型调用分别识别，mask/反推等模型路径仍遵守预算与实际生成交互 |
| emotion、portraitTexture、angle、lighting | 共享人像/视觉变换，统一工作区；这里只改变图片，不自动创建短剧角色、设定或导演数据 |
| panorama | 可选空间扩展，明确纳入且实际支持才开放 |
| superResolve | 目前工具 ID 类型和 handler 中有声明，但未在当前工具数组发现对应条目；不作为已开放功能，新增入口前单独验收 |

### 4.6 节点弹窗与旁路入口

| 已有组件/职责 | 归属与处理 |
| --- | --- |
| canvas-node-prompt-panel、canvas-config-node-panel | 共享生成配置，真实提交仍由宿主控制；专业特有参数按 schema/贡献 ID 校验 |
| canvas-node-crop/split/upscale/annotation/mask-edit-dialog | 共享视觉，统一工作区；局部重绘等远程生成不能伪装成纯本地编辑 |
| canvas-node-angle/lighting/emotion-dialog、canvas-node-camera-dialog | 前三者按共享视觉；camera 按实际调用的视觉变换或导演业务分别校验，不能由一个总开关同时放行 |
| canvas-character-reference-node、canvas-script-node、director/ | 短剧角色/脚本/导演面板，短剧/通用；人像图片本身仍是共享素材 |
| canvas-timeline-dialog、字幕和视频生产面板 | 共享媒体制作，短剧/通用；保留实际就绪状态，不解禁隐藏的未就绪编辑入口 |

旁路覆盖拖拽、右键、快捷键、双击、资产插入、对话带入、粘贴/复制/导入、批量表、工作流嵌套、旧回执重放；创建专业节点与安全维护旧节点分别处理。不能仅在工具栏 resolver 上做筛选。

## 5. 页面与作品功能拆分

| 当前位置 | 宿主保留 | 统一入口与维护归属 |
| --- | --- | --- |
| pages/create/ | 对话、附件、历史、模型选择、生成方式与发送恢复 | 展示名称、欢迎语与输入提示来自统一 JSON，专业说明来自有效插件；图像/视频生成权限不由文案决定 |
| pages/canvas/project.tsx、canvas-assistant-* | 画布壳、交互、选区、版本、助手生命周期 | 节点、工具栏、专业面板使用同源能力结果；逐步移出专业分派，不重写整页 |
| pages/projects/detail.tsx | 作品标题、归属、导航壳、素材、画布、基础设置 | 现 overview 混有制作数据，拆出共用概览与短剧制作统计；不让设计概览请求分集/分镜数据 |
| detail/chapters.tsx | 不挪进公共作品壳 | 短剧章节/剧本，短剧/通用 |
| detail/workflow*.tsx | 复用模型/任务服务 | 短剧分镜生产，短剧/通用；不为设计创建空 chapter/unit |
| detail/editor.tsx | 底层时间线、媒体、导出服务可共用 | 当前项目成片流程归媒体制作，短剧/通用；设计专用动态作品流程以后独立声明 |
| detail/assets.tsx、project-character-* | 普通资源链接与引用校验 | 角色设定、角色造型、配音资料按专业分组；设计保留普通素材与品牌资料引用，不要求角色字段 |
| detail/settings.tsx | 名称、基础信息、所有权等公共设置 | 片长/分集/剧本等业务字段留短剧面板；品牌/尺寸等有真实保存合同后再增设计面板 |
| /assets、/logs、/skills、/plugins、/settings | 宿主页面与服务继续共用 | 保留统一页面，移除创作模式设置与过滤 |

导航过滤不是访问控制：直接访问不适用专业 URL 时显示明确原因，并提供回到作品概览；停止不需要的数据查询。对应写 API 与 operations 同样检查能力；安全的历史查看由宿主读取路径提供，不执行停用插件。当前部分 API 同时返回公共和短剧字段，必须分离查询/写字段策略，不能只靠前端隐藏 Tabs。

独立创作仍可不创建作品。不借用 Project.type、chapter/unit 存创作方向；既有作品归属和字段不批量重写。完整设计文档模型另按真实编辑器实现，Artifact 只引用其版本。

## 6. 业务操作、宿主工具与其他写入口

本节列出现有默认 operations 注册路径；工具名不是全部产品功能。前端直连的上传、项目写入、媒体处理和任务提交也必须进入领域校验，不能只给 Agent 工具加过滤。

| 现有 operation ID / 组 | 归属 | 具体策略 |
| --- | --- | --- |
| canvas.get、canvas.search | 宿主画布读取 | 入口范围与资源归属决定能读什么；历史专业数据可安全读取，不自动激活其编辑器 |
| project.media.search、project.canvas.search | 宿主项目内检索 | 只检索可信关联范围，不因为 project 名称就归短剧或授予跨作品权限 |
| asset.list、asset.get、task.get、model.catalog、document.read | 宿主资源/任务/模型/文本 | 统一工作区复用；各入口现有白名单和明确引用限制继续生效，不因在表中就全部开放 |
| media.overview、media.inspect、media.check | 共享媒体读取 | 统一工作区可按任务发现；读取图片、视频、音频分别验模型能力与来源，不等于获得剪辑写权限 |
| skill.catalog、skill.get、skill.file | 宿主技能读取 | 目录和固定版本读取共用；本轮候选与正文按用户常用、明确选择和任务装配；不执行包内脚本 |
| canvas.node.move/delete、canvas.edge.create/delete | 宿主几何/结构 | 校验目标、输入合同、revision；维护旧节点可用，不得借创建连线触发停用专业副作用 |
| canvas.node.update、canvas.nodes.create、canvas.node.configure、canvas.node.bind_asset | 宿主通用写入 | 按 nodeType、实际修改字段、command、输出类型、模型/资源引用检查专业能力；普通 metadata 不能藏专业动作 |
| canvas.document.commit | 宿主整文档写入 | 对新旧文档做有界差异校验，未知/停用节点只能无损保留；新增、复制、修改专业内容按实际操作验能力，不能只校验最外层 commit |
| canvas.script.rows.append、canvas.script.row.update、canvas.script.row.remove | 短剧脚本写入 | 短剧/通用，且节点已发布或明确允许历史维护；开发中状态不因工具已注册而绕过 |
| canvas.timeline.update、canvas.timeline.render | 共享媒体制作写入/本地渲染 | 短剧/通用按真实能力开放；本地免费渲染仍是副作用，保留归属、CAS、任务与幂等检查 |
| canvas.generation.propose | 宿主生成提议 | 统一工作区可用于允许的节点/效果；保留用户确认，提议不代表已提交；禁止通过生成参数调用停用专业操作 |
| canvas.task.bind、conversation.message.attach | 宿主交付绑定 | 已提交原任务可回读/交付，不重复提交；绑定不能伪造新类型或覆盖用户较新内容 |
| creation.draft.get | 创作入口生成状态读取 | 复用对话归属，不把媒体草稿当文字 Artifact |
| creation.draft.upsert | 用户媒体编辑路径 | 登记存在不代表文本 Agent 可用，继续拒绝其写入；用户编辑按当前生成方式及真实参数校验 |
| creation_question、creation_plan、skill_load | Node 宿主交互工具 | 不是新 Go 业务操作；问题只在必要时问、计划按任务更新、技能固定版本读取，不开放设置或专业越权 |
| 工具发现与延迟 schema | 官方 Durable 扩展 | 搜索范围受允许能力上限限制；知道名称、历史已发现或嵌套调用都不能绕过 Go 执行策略 |

拟新增 creative.artifact.* 的归属和版本合同沿用主设计第 6 节，不提前注册 stub。新业务能力从领域窄端口到 operations 单向接入；已有实现的逻辑归属改变不要求迁移历史回执和旧 operation ID。

## 7. 专业插件的具体接入合同

### 7.1 格式与能力边界

沿用 .vetra-plugin ZIP、manifest.json 和既有安装、启停、更新、卸载链路。专业声明使用 vetra.plugin/v3 和 package-v1 容器；旧 v1/v2 协议与贡献合同继续由原校验路径处理。

| 字段 | 当前合同 |
| --- | --- |
| contributes.professional | 专业说明数组；每项 id、name、features、instructions。features 引用已有能力，不是权限或节点白名单 |
| contributes.skills | 配套技能 id、path；资源必须位于 skills/ 下，按技能包与体积规则校验，不执行脚本 |
| contributes.dependencies | 依赖 id、version；精确版本校验，缺失、停用或循环依赖不进入有效上下文 |
| canvasNodes / providers / workflows | 沿用已有贡献合同及唯一 owner；不改变用户选择的模型和渠道 |

上传清单不能注册可信 Go 执行器或任意 React 组件。声明式节点与尚未完成的隔离运行时仍按真实实现能力处理，安装成功不代表任意代码已可执行。

### 7.2 配置和实现唯一来源

- `creative-copy.ts` 提供展示文案。节点和工具沿用 node-registry、tool-registry 与现有领域实现。
- backend/internal/plugincontext 从已提交的 plugin_registry 读取当前有效插件说明及精确依赖，用于每轮上下文，不接受浏览器或模型提供的替代清单。
- Go operations 保持业务授权权威；Node 依据授权描述呈现工具，调用时仍由 Go 检查入口、对象归属和参数。
- 内置类型只注册一次；专业声明引用已有功能，不能覆盖同一节点 ID。第三方贡献仍须通过原协议校验。
- UI、纯算法、API、领域服务和仓库层保持原依赖方向，不为取消模式搬迁整个业务目录。

### 7.3 安装、启用和执行

1. 宿主校验操作者权限、包路径、大小、协议版本、贡献唯一性及依赖。
2. 按原发布机制提交不可变包和有效贡献，不自动下载缺失依赖或调用付费模型。
3. 配套技能沿用受管安装身份和固定版本；失败返回具体原因，不伪造安装成功。
4. 有效功能由已安装、平台允许、用户有效启用、精确依赖、真实实现和资源权限共同决定。
5. 新回合读取有效插件上下文及任务相关技能；所有操作仍经 Go 执行授权。
6. 停用或卸载阻止后续依赖操作，保留作品和已接收任务的结果与引用。

### 7.4 依赖与冲突

缺失或停用依赖不自动扩大授权；相关执行明确不可用。相同 ID 的不同实现不能按加载顺序覆盖，原同 owner 的幂等注册继续保留。插件说明与技能不能削弱宿主授权、覆盖明确用户要求或替代生成确认。

## 8. 系统/插件配套技能与用户技能

### 8.1 保留一套技能系统，补充管理关系

当前技能有 owner、SourceType、来源 URL/commit、SkillVersion、文件与内容 hash；常用收藏由 UserSkillPreference.Enabled 保存。启动链不再清理旧 builtin 技能或自动补建、刷新技能包；现有受管技能使用 managedBy 及插件绑定，不恢复旧 builtin 种子。

受管安装使用当前可信工作区内的管理关系，不另建技能正文仓库：

| 信息 | 具体决策 |
| --- | --- |
| 来源 origin | 记录实际 markdown/zip/github/插件包资源及地址/commit/hash，表示内容从哪里来 |
| 维护方 managedBy | user 或 host；插件配套使用 host 管理并记录 pluginId + packageSkillKey + pluginVersion，表示谁更新和保护此安装 |
| 安装身份 | 复用技能稳定 ID；同名不同 ID 可以共存。工作区 + pluginId + packageSkillKey 保证配套安装幂等，不按名称覆盖 |
| 权限范围 | owner/scope 仍来自 Go；系统或官方标签不创建跨用户可读全局技能。管理分类由宿主计算，包内声明不能自称可信 |

关系在技能领域做最小字段/绑定扩展，具体迁移同步数据库/API 文档。原用户技能按既有来源与所有权识别为用户维护，不借迁移改变正文、收藏或历史版本。旧 builtin 记录保持原状，不在启动时自动清理或重置。

### 8.2 用户可做什么

| 操作 | 用户安装/创建技能 | 系统/插件配套技能 |
| --- | --- | --- |
| 收藏或取消常用 | 可以 | 可以，不影响维护方 |
| 本轮明确选择 | 在可用与权限允许时可以 | 同样规则，不因官方就强制加载 |
| 修改内容 | 按现有包类型编辑/更新合同 | 原包只读；“复制为我的技能”生成新 ID 并保留来源引用 |
| 更新 | 用户明确更新来源，固定新版本 | 经宿主/插件明确更新，创建新版本；不覆盖旧版本与用户副本 |
| 停用/卸载 | 用户可移除可用安装；历史处理见下文 | 可停用，不自动重装；必需依赖因此不满足时明确阻断相关能力，停用不改变工作区或历史数据 |

“取消常用”只是减少目录推荐，现有 Enabled 字段不是硬禁用许可。新增受管停用状态必须独立记录有效状态，不把收藏改名当授权；已停用技能即使有旧 pin 也不能继续向模型读取正文。强制执行的权限/真实行为规则属于宿主，不伪装成不可停用技能。

首期不随机附送一批系统技能。配套安装只发生在用户明确接受的插件安装/更新流程，界面列出技能、版本与可选项；必需项被拒绝则相关能力不可用，不后台恢复。专业声明不触发隐式下载。

### 8.3 候选、正文与版本

候选来源为用户常用和本轮明确选择；先按身份、实际安装、有效状态、插件依赖和预算过滤，再按任务相关性加载。技能内容不授予额外工具权限。

当前 skill.catalog/AgentCatalog 主要发布用户常用摘要；实施时由 Go 生成含来源标签的有界候选，复用 skill.get/file 和 skill_load，不能只改前端推荐列表。技能正文继续固定 skillId + versionId + contentHash；已有明确选择数量/正文大小限制保留，不扩大为全量注入。

旧 loadedSkills 是历史，activeTaskSkills 才是当前任务适用项。系统技能也不能永久污染后续任务；同名显示维护方与来源，不自动替换。技能文件存在 scripts/ 只表明包内有文件，当前仍按 unsupportedCapabilities 报告，不自动执行。

### 8.4 更新、停用与删除安全

活动回合固定所用版本；正常更新等回合结束或用户停止后生效，安全撤权立即阻止后续读取/执行。新版本只进入新轮，恢复不把旧 pin 替换成最新。

卸载专业插件默认解绑/停用其受管技能，保留用户副本和明确独立安装的技能。多个功能引用同一包时按绑定关系检查，不按同名整批删除。删除前检查活动回合、历史、成果与插件引用；先撤销未来可用性，不销毁仍被引用的不可变版本和来源证据。留存版本用于历史审计不等于允许继续装入模型。

当前 DeleteSkill 先删数据库记录再删文件；它不能直接充当新受管卸载合同。实施时先设计引用保护和可重试清理：物理删除失败不得丢失剩余对象索引，不复用旧全量删除路径清理受管包。保留原历史 transcript，不为了卸载伪造删除已读内容的承诺。

## 9. 实施顺序与完成门槛

| 步骤 | 交付边界 |
| --- | --- |
| 1. 删除模式运行面 | 删除设置组件、API/store/policy、后端模式包和全部执行过滤 |
| 2. 保留统一功能 | 19 个内置节点与所有工具入口使用既有实现，继续保留真实开发中状态和界面复杂度 |
| 3. 保留领域检查 | 项目与节点所有权、回合围栏、CAS、任务目标、生成确认不依赖创作模式 |
| 4. 保留插件和技能 | v3 声明、有效状态、精确依赖、受管技能、固定版本与按需上下文 |
| 5. 清理数据结构 | v27 删除旧模式表与回合/技能模式字段，验证数据和迁移 ledger 保留及重开 |
| 6. 更新文档与验证 | 公开 API、数据库和功能地图同步；实际测试结果见落地计划 |

## 10. 明确取舍

| 问题 | 处理 |
| --- | --- |
| 展示配置演变成隐藏模式 | JSON 只保留文字，不保存节点和工具清单 |
| 统一功能被理解为开放开发中入口 | script、media-conversion 与逐帧拉片的新建仍受原发布状态约束 |
| frame 同时用于多种容器 | 文件夹、引用组、分镜组均可用；不批量改写旧 frame 数据 |
| 人像造型室依赖角色面板 | 保留实际作品绑定和已有面板，取消创作方向门槛 |
| 删除模式时误删插件 | 保留插件生命周期和真实依赖，不恢复任意代码执行 |
| 删除模式时误删权限 | 保留入口和资源授权；创作对话不能写画布，只读不能写入 |
| 历史内容与新建能力不同 | 保留历史查看与维护；新建仍校验真实实现，缺渲染器使用原回退 |
| 技能共存导致每轮上下文过大 | 复用常用摘要、明确引用和按任务加载，不全量注入 |

## 11. 最小充分验收清单

1. 搜索生产代码，不再有模式设置、选择、快照、节点或工具过滤；旧名称只允许存在迁移清理与迁移测试。
2. 文本、视觉、媒体与作品功能在统一界面共存，四组工具栏、搜索、粘贴、导入和复制不再经过模式检查。
3. 七项展示文案从统一 JSON 读取，不影响生成方式、界面复杂度、工具授权与节点名称。
4. 只读、资源归属、CAS、任务目标和回合围栏继续拒绝越权；开发中节点不能绕过新建检查。
5. 插件状态和精确依赖正确，受管技能与用户技能版本、停用、引用和删除保护保留。
6. v22 与已有模式状态升级至 v27，保留作品和历史、移除旧字段，重复启动不重复迁移。
7. 浏览器替身、构建、领域专项与实际付费生成分开记录；未做完整桌面联调不能称全量验收。

## 12. 阅读入口与证据

- [节点枚举](../../web/src/types/canvas.ts)、[内置定义](../../web/src/lib/canvas/node-registry/definitions/builtin-nodes.tsx)、[发布限制](../../web/src/lib/canvas/canvas-feature-availability.ts)、[节点渲染](../../web/src/components/canvas/canvas-node-content.tsx)。
- [添加菜单](../../web/src/lib/canvas/tool-registry/definitions/add-node-menu-tools.tsx)、[主工具栏](../../web/src/lib/canvas/tool-registry/definitions/main-toolbar-tools.tsx)、[多选工具](../../web/src/lib/canvas/tool-registry/definitions/selection-toolbar-tools.tsx)、[悬浮工具](../../web/src/lib/canvas/tool-registry/definitions/node-hover-tools.tsx)、[图片工具](../../web/src/components/canvas/canvas-image-toolbar-tools.tsx)。
- [作品页面](../../web/src/pages/projects/detail.tsx)、[业务操作注册](../../backend/internal/operations/ops.go)、[插件包](../../backend/internal/protocol/package.go)、[插件安装](../../backend/internal/plugins/mutate.go)、[清单校验](../../backend/internal/protocol/manifest.go)。
- [技能模型](../../backend/internal/model/models_platform.go)、[技能资源](../../backend/internal/skills/agent_resources.go)、[常用技能](../../backend/internal/skills/favorites.go)、[技能重启保留回归](../../backend/internal/bootstrap/skills_restart_test.go)。
