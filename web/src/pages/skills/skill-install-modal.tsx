import { App, Button, Form, Input, Select, Upload, type UploadFile } from "antd";
import { AppDialog } from "@/components/ui/product/app-modal";
import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { FileArchive, FileText, GitBranch, UploadCloud } from "lucide-react";
import { useEffect, useState } from "react";

import { fallbackSkillCategories } from "@/pages/skills/skill-catalog";
import { installGitHubSkill, installSkillUpload, type Skill } from "@/services/api/skills";
import { getErrorMessage } from "@/lib/errors";

type InstallMode = "markdown" | "zip" | "github";

type InstallFormValues = {
    name?: string;
    description?: string;
    url?: string;
    ref?: string;
    subdir?: string;
    tag: string;
};

const modeOptions = [
    { value: "github", label: <span className="inline-flex items-center gap-1.5"><GitBranch className="size-3.5" />GitHub</span> },
    { value: "markdown", label: <span className="inline-flex items-center gap-1.5"><FileText className="size-3.5" />Markdown</span> },
    { value: "zip", label: <span className="inline-flex items-center gap-1.5"><FileArchive className="size-3.5" />ZIP 技能包</span> },
];

export function SkillInstallModal({ open, onClose, onInstalled }: { open: boolean; onClose: () => void; onInstalled: (skill: Skill) => void }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<InstallFormValues>();
    const [mode, setMode] = useState<InstallMode>("markdown");
    const [fileList, setFileList] = useState<UploadFile[]>([]);
    const [installing, setInstalling] = useState(false);

    useEffect(() => {
        if (!open) return;
        setMode("markdown");
        setFileList([]);
        form.resetFields();
        form.setFieldsValue({ tag: "creative" });
    }, [form, open]);

    const install = async () => {
        let values: InstallFormValues;
        try { values = await form.validateFields(); } catch { return; }
        const file = fileList[0]?.originFileObj;
        if (mode !== "github" && !file) {
            message.warning(`请选择一个 ${mode === "zip" ? "ZIP 技能包" : "Markdown 文件"}`);
            return;
        }
        setInstalling(true);
        try {
            const result = mode === "github"
                ? await installGitHubSkill({ url: values.url!.trim(), ref: values.ref?.trim() || undefined, subdir: values.subdir?.trim() || undefined, tag: values.tag })
                : await installSkillUpload({
                    file: file as File,
                    sourceType: mode,
                    name: values.name || undefined,
                    description: values.description || undefined,
                    tag: values.tag,
                });
            message.success("技能已导入");
            onInstalled(result.skill);
        } catch (error) {
            message.error(getErrorMessage(error, "技能导入失败"));
        } finally {
            setInstalling(false);
        }
    };

    return (
        <AppDialog
            className="skill-install-modal"
            open={open}
            size="standard"
            busy={installing}
            title="导入技能"
            closeLabel="关闭导入技能"
            onClose={onClose}
            footer={<>
                <Button disabled={installing} onClick={onClose}>取消</Button>
                <Button type="primary" loading={installing} onClick={() => void install()}>导入技能</Button>
            </>}
        >
            <p className="mb-4 text-sm leading-6 text-foreground/55">从 GitHub、Markdown 或 ZIP 导入技能，保存到本地使用。GitHub 技能仅在手动更新时获取新版本。</p>
            <SegmentedControl className="skill-install-mode" block disabled={installing} options={modeOptions} value={mode} onChange={(value) => { setMode(value as InstallMode); setFileList([]); }} />

            <Form form={form} disabled={installing} layout="vertical" requiredMark="optional" className="skill-install-form">
                {mode === "github" ? <>
                    <Form.Item name="url" label="GitHub 地址" rules={[{ required: true, whitespace: true, message: "请输入 GitHub 仓库或技能目录地址" }, { validator: (_, value) => {
                        if (!value?.trim()) return Promise.resolve();
                        try { const url = new URL(value.trim()); if (url.protocol === "https:" && url.host === "github.com" && !url.username && !url.password && !url.search && !url.hash && url.pathname.split("/").filter(Boolean).length >= 2) return Promise.resolve(); } catch { /* 表单内显示地址错误。 */ }
                        return Promise.reject(new Error("请输入 https://github.com 下的公开仓库地址"));
                    } }]}><Input placeholder="https://github.com/owner/repository" maxLength={2000} autoComplete="off" /></Form.Item>
                    <div className="grid gap-x-3 sm:grid-cols-2">
                        <Form.Item name="ref" label="分支 / 标签" extra="留空时使用仓库默认分支"><Input placeholder="例如 main" maxLength={255} autoComplete="off" /></Form.Item>
                        <Form.Item name="subdir" label="技能目录" extra="仓库有多个技能时填写目录路径"><Input placeholder="例如 skills/storyboard" maxLength={1000} autoComplete="off" /></Form.Item>
                    </div>
                </> : <>
                        <Upload.Dragger
                            accept={mode === "zip" ? ".zip,application/zip" : ".md,.markdown,text/markdown"}
                            maxCount={1}
                            fileList={fileList}
                            beforeUpload={(file) => {
                                if (file.size > 20 * 1024 * 1024) {
                                    message.error("技能文件不能超过 20MB");
                                    return Upload.LIST_IGNORE;
                                }
                                return false;
                            }}
                            onChange={({ fileList: next }) => setFileList(next.slice(-1))}
                            onRemove={() => { setFileList([]); return true; }}
                        >
                            <UploadCloud className="mx-auto mb-3 size-8 text-foreground/38" />
                            <div className="text-sm font-medium">拖入或选择 {mode === "zip" ? "ZIP 技能包" : "Markdown 文件"}</div>
                            <div className="mt-1 text-xs text-foreground/45">{mode === "zip" ? "根目录或唯一子目录中必须包含 SKILL.md" : "普通 .md 会作为技能入口 SKILL.md 安装"}</div>
                        </Upload.Dragger>
                        <div className="mt-4 grid gap-x-3 sm:grid-cols-2">
                            <Form.Item name="name" label="覆盖名称" extra="可选，留空时自动读取"><Input maxLength={80} autoComplete="off" /></Form.Item>
                            <Form.Item name="description" label="覆盖简介" extra="可选，留空时自动读取"><Input maxLength={500} autoComplete="off" /></Form.Item>
                        </div>
                    </>}

                <div className="grid gap-x-3 sm:grid-cols-2">
                    <Form.Item name="tag" label="技能分类" rules={[{ required: true, message: "请选择技能分类" }]}>
                        <Select options={fallbackSkillCategories} />
                    </Form.Item>
                </div>
            </Form>
        </AppDialog>
    );
}
