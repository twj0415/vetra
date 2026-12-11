/**
 * 创作页与助手的界面文案：助手名称、欢迎语、空态、输入提示与建议语只在这里修改。
 * 页面只读取这里的值，不在组件里另写一份相同含义的文案。
 */
export const creativeCopy = {
    assistantName: "助手",
    creationName: "创作助手",
    canvasName: "画布助手",

    /** 创作首页轮播的欢迎语，第一条同时是默认标题。 */
    creationWelcomes: [
        { title: "今天，想创作些什么？", description: "描述你的想法，生成文字、图片与视频。" },
        { title: "不限行业与题材", description: "故事、海报、商品图、社媒内容，都可以从这里开始。" },
        { title: "模型由你选择", description: "接入常用的文本、图片和视频模型，不绑定单一服务商。" },
        { title: "数据由你掌控", description: "作品与素材保存在你的工作区，仅在生成时调用你配置的模型服务。" },
    ],
    creationEmptyTitle: "今天，想创作些什么？",
    creationEmptyDescription: "描述你的想法，生成文字、图片与视频。",

    canvasEmptyTitle: "想在这张画布上做什么？",
    canvasStarters: [
        { label: "总结画布", prompt: "总结当前画布的内容和创作进度" },
        { label: "完善选中节点", prompt: "为选中节点补充可直接生成的提示词" },
        { label: "整理画布", prompt: "整理画布并按顺序连线" },
    ],

    composerPlaceholder: "描述你的想法，或用 @ 引用素材",
    textPlaceholder: "聊想法、写内容，@ 引用素材，/ 调用技能",
    imagePlaceholder: "描述想生成的图片，可添加参考素材",
    videoPlaceholder: "描述画面、动作和声音，可添加参考素材",

    textSuggestions: [
        "输入 @ 引用已添加素材，输入 / 选择本轮技能",
        "给我一个想法，一起写故事、改文案、整理创作方案",
        "拖入图片或文件，围绕参考素材继续创作",
    ],
    imageSuggestions: ["描述主体、构图和风格，把想法变成画面"],
    imageReferenceSuggestions: ["添加参考素材，再说明你想保留或调整的细节"],
    videoSuggestions: ["描述人物动作、镜头运动和氛围，让画面动起来"],
    videoReferenceSuggestions: ["添加参考素材，说明画面如何开始、如何变化"],
};
