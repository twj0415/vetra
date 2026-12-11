/** 对象没有名称时显示或写入的默认名称。新建对象和展示兜底使用同一份文案。 */
type DefaultNameKey = "asset" | "canvas" | "channel" | "character" | "folder" | "frame" | "material" | "project" | "skill" | "style" | "workspace";

// 值类型保持 string：默认参数会按字面量推断类型，写成 as const 会把参数收窄成固定文案。
export const DEFAULT_NAMES: Readonly<Record<DefaultNameKey, string>> = {
    asset: "未命名资产",
    canvas: "未命名画布",
    channel: "未命名渠道",
    character: "未命名角色",
    folder: "未命名文件夹",
    frame: "未命名背板",
    material: "未命名素材",
    project: "未命名作品",
    skill: "未命名技能",
    style: "未命名风格",
    /** 画布顶栏对未命名项目的显示名。 */
    workspace: "未命名工作区",
};
