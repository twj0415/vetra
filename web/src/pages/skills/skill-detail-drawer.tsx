import { App, Button, Input, Skeleton, Tree } from "antd";
import { AppDialog } from "@/components/ui/product/app-modal";
import { SkillFavoriteButton } from "@/components/skills/skill-favorite-button";
import { Tooltip } from "@/components/ui/base/tooltip";

import { SegmentedControl } from "@/components/ui/base/segmented-control";
import type { DataNode } from "antd/es/tree";
import { ChevronRight, Code2, Download, File, FileArchive, FileCode2, FileImage, FileText, Folder, FolderOpen, Pencil, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { formatSkillDate, skillCategoryLabel } from "@/pages/skills/skill-catalog";
import { getSkillFile, getSkillFileBlob, listSkillFiles, skillFileRawURL, type Skill, type SkillCategory, type SkillPackageFile, type SkillPackageFileContent } from "@/services/api/skills";
import { getErrorMessage } from "@/lib/errors";
import { assertUserScope, captureUserScope } from "@/lib/user-scope-guard";
import { reportOwnedMediaSave, saveOwnedOrBrowserBlob } from "@/services/desktop-media-save";

type PreviewMode = "preview" | "source";

export function SkillDetailModal({ skill, loading, updating, categories, onClose, onEdit, onUpdate }: { skill: Skill | null; loading: boolean; updating: boolean; categories: SkillCategory[]; onClose: () => void; onEdit: (skill: Skill) => void; onUpdate: (skill: Skill) => void }) {
    const { message } = App.useApp();
    const [files, setFiles] = useState<SkillPackageFile[]>([]);
    const [filesLoading, setFilesLoading] = useState(false);
    const [filesError, setFilesError] = useState("");
    const [activePath, setActivePath] = useState("SKILL.md");
    const [content, setContent] = useState<SkillPackageFileContent | null>(null);
    const [contentLoading, setContentLoading] = useState(false);
    const [contentError, setContentError] = useState("");
    const [previewMode, setPreviewMode] = useState<PreviewMode>("preview");
    const [pathFilter, setPathFilter] = useState("");
    const [downloading, setDownloading] = useState(false);

    useEffect(() => {
        if (!skill) {
            setFiles([]);
            setContent(null);
            return;
        }
        let cancelled = false;
        setFilesLoading(true);
        setFilesError("");
        setPathFilter("");
        listSkillFiles(skill.skillId)
            .then((result) => {
                if (cancelled) return;
                setFiles(result.files);
                const first = result.files.find((file) => file.path === "SKILL.md")?.path || result.files[0]?.path || "";
                setActivePath(first);
            })
            .catch((error) => {
                if (cancelled) return;
                setFiles([]);
                setFilesError(getErrorMessage(error, "技能文件加载失败"));
            })
            .finally(() => {
                if (!cancelled) setFilesLoading(false);
            });
        return () => { cancelled = true; };
    }, [skill?.skillId, skill?.versionId]);

    useEffect(() => {
        if (!skill || !activePath) {
            setContent(null);
            return;
        }
        let cancelled = false;
        setContentLoading(true);
        setContentError("");
        getSkillFile(skill.skillId, activePath)
            .then((result) => { if (!cancelled) setContent(result.file); })
            .catch((error) => {
                if (cancelled) return;
                setContent(null);
                setContentError(getErrorMessage(error, "文件读取失败"));
            })
            .finally(() => { if (!cancelled) setContentLoading(false); });
        return () => { cancelled = true; };
    }, [activePath, skill?.skillId, skill?.versionId]);

    useEffect(() => {
        setPreviewMode("preview");
    }, [activePath]);

    const visibleFiles = useMemo(() => {
        const needle = pathFilter.trim().toLowerCase();
        return needle ? files.filter((file) => file.path.toLowerCase().includes(needle)) : files;
    }, [files, pathFilter]);
    const treeData = useMemo(() => buildSkillTree(visibleFiles), [visibleFiles]);
    const filePaths = useMemo(() => new Set(files.map((file) => file.path)), [files]);
    const selectedFile = files.find((file) => file.path === activePath);
    const canPreviewMarkdown = selectedFile?.kind === "markdown" && !content?.binary;

    const downloadFile = async () => {
        if (!skill || !selectedFile || downloading) return;
        const path = selectedFile.path;
        const expectedScope = captureUserScope();
        setDownloading(true);
        try {
            await reportOwnedMediaSave(message, getSkillFileBlob(skill.skillId, path, expectedScope).then((blob) => {
                assertUserScope(expectedScope);
                return saveOwnedOrBrowserBlob(path.split("/").pop() || "未命名文件", blob);
            }));
        } finally {
            setDownloading(false);
        }
    };

    return (
        <AppDialog
            className="skill-package-modal"
            open={Boolean(skill)}
            width="82vw"
            bodyClassName="skill-package-body"
            title={skill?.skillName || "技能详情"}
            subtitle={skill ? <>
                <span className="block"><span>{skillCategoryLabel(skill.tag, categories)}</span><span aria-hidden="true"> / </span><span>{sourceLabel(skill.sourceType)}</span><span aria-hidden="true"> / </span><span>v{skill.version || "1"}</span><span aria-hidden="true"> / </span><span>更新于 {formatSkillDate(skill.updatedAt)}</span></span>
                <span className="mt-1 block line-clamp-2 max-w-4xl">{skill.description}</span>
                {skill.sourceType === "github" && skill.sourceUrl ? <span className="mt-1 block truncate"><a href={skill.sourceUrl} target="_blank" rel="noreferrer" className="hover:underline">{skill.sourceUrl.replace("https://github.com/", "")}</a>{skill.sourceRef ? ` · ${skill.sourceRef}` : ""}{skill.sourceCommit ? ` · ${skill.sourceCommit.slice(0, 8)}` : ""}</span> : null}
            </> : null}
            extra={skill ? <div className="skill-package-actions">
                <SkillFavoriteButton skill={skill} />
                {skill.isOwner && skill.sourceType === "github" ? <Button icon={<RefreshCw className="size-4" />} loading={updating} disabled={loading} onClick={() => onUpdate(skill)}>手动更新</Button> : null}
                {skill.isOwner ? <Button disabled={loading || updating} icon={<Pencil className="size-4" />} onClick={() => onEdit(skill)}>编辑</Button> : null}
            </div> : null}
            onClose={onClose}
        >
            {skill ? (
                    <div className="skill-package-workspace">
                        <aside className="skill-package-sidebar" aria-label="技能文件">
                            <div className="skill-package-sidebar-summary">
                                <span><FileArchive className="size-3.5" />{skill.fileCount || files.length} 个文件</span>
                                <span>{formatBytes(skill.totalBytes)}</span>
                            </div>
                            <Input allowClear size="small" value={pathFilter} onChange={(event) => setPathFilter(event.target.value)} placeholder="筛选文件…" prefix={<File className="size-3.5 text-foreground/30" />} />
                            <div className="skill-package-tree thin-scrollbar">
                                {filesLoading || loading ? <Skeleton active title={false} paragraph={{ rows: 10 }} /> : filesError ? <div className="skill-package-empty">{filesError}</div> : treeData.length ? (
                                    <Tree
                                        blockNode
                                        showIcon
                                        showLine={false}
                                        defaultExpandAll
                                        expandAction="click"
                                        selectedKeys={activePath ? [activePath] : []}
                                        treeData={treeData}
                                        switcherIcon={({ expanded, isLeaf }) => isLeaf ? null : <ChevronRight aria-hidden="true" className={`skill-package-tree-chevron size-3.5 ${expanded ? "is-expanded" : ""}`} />}
                                        onSelect={(keys, info) => { if (!info.node.children?.length && keys[0]) setActivePath(String(keys[0])); }}
                                    />
                                ) : <div className="skill-package-empty">没有匹配文件</div>}
                            </div>
                        </aside>

                        {/* 页面外壳已有 main 地标，文件预览只是对话框里的一个区域。 */}
                        <section className="skill-package-preview" aria-label="文件预览">
                            <div className="skill-package-preview-toolbar">
                                <div className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/58">{activePath || "请选择文件"}</div>
                                {canPreviewMarkdown ? <SegmentedControl size="sm" value={previewMode} onChange={(value) => setPreviewMode(value as PreviewMode)} options={[{ value: "preview", label: <span className="inline-flex items-center gap-1"><FileText className="size-3.5" />预览</span> }, { value: "source", label: <span className="inline-flex items-center gap-1"><Code2 className="size-3.5" />源码</span> }]} /> : null}
                                {selectedFile && !loading && !filesLoading ? <Tooltip title="下载原始文件">
                                    <Button type="text" aria-label="下载原始文件" loading={downloading} icon={<Download className="size-4" />} onClick={() => void downloadFile()} />
                                </Tooltip> : null}
                            </div>
                            <div className="skill-package-preview-body thin-scrollbar">
                                {contentLoading ? <Skeleton active paragraph={{ rows: 18 }} /> : contentError ? <div className="skill-package-empty">{contentError}</div> : content && selectedFile ? (
                                    <SkillFilePreview skill={skill} file={selectedFile} content={content} mode={previewMode} filePaths={filePaths} onNavigate={setActivePath} downloading={downloading} onDownload={() => void downloadFile()} />
                                ) : <div className="skill-package-empty">从左侧选择一个文件</div>}
                            </div>
                        </section>
                    </div>
            ) : null}
        </AppDialog>
    );
}

function SkillFilePreview({ skill, file, content, mode, filePaths, onNavigate, downloading, onDownload }: { skill: Skill; file: SkillPackageFile; content: SkillPackageFileContent; mode: PreviewMode; filePaths: Set<string>; onNavigate: (path: string) => void; downloading: boolean; onDownload: () => void }) {
    const rawURL = skillFileRawURL(skill.skillId, file.path);
    if (content.binary) {
        if (file.kind === "image") return <div className="skill-package-media-stage"><img src={rawURL} alt={file.path} /></div>;
        if (file.kind === "video") return <div className="skill-package-media-stage"><video src={rawURL} controls playsInline preload="metadata" /></div>;
        if (file.kind === "audio") return <div className="skill-package-media-stage"><audio src={rawURL} controls preload="metadata" /></div>;
        return <div className="skill-package-empty">
            <FileArchive className="mb-3 size-9" />
            <div>该文件不支持在线预览</div>
            <Button className="mt-3" loading={downloading} icon={<Download className="size-4" />} onClick={onDownload}>下载原始文件</Button>
        </div>;
    }
    if (file.kind === "markdown" && mode === "preview") {
        return <SkillMarkdown source={content.content} currentPath={file.path} filePaths={filePaths} onNavigate={onNavigate} />;
    }
    return <pre className="skill-package-source"><code>{content.content}</code></pre>;
}

function SkillMarkdown({ source, currentPath, filePaths, onNavigate }: { source: string; currentPath: string; filePaths: Set<string>; onNavigate: (path: string) => void }) {
    const navigate = (event: MouseEvent<HTMLAnchorElement>, href?: string) => {
        const target = resolveSkillPath(currentPath, href || "");
        if (!target || !filePaths.has(target)) return;
        event.preventDefault();
        onNavigate(target);
    };
    return (
        <article className="skill-package-markdown">
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                    a: ({ children, href }) => <a href={href} target={isExternalURL(href) ? "_blank" : undefined} rel={isExternalURL(href) ? "noreferrer" : undefined} onClick={(event) => navigate(event, href)}>{children}</a>,
                    table: ({ children }) => <div className="skill-package-table-wrap"><table>{children}</table></div>,
                    img: ({ src, alt }) => {
                        if (isExternalURL(src)) return <img src={src} alt={alt || ""} loading="lazy" />;
                        const target = resolveSkillPath(currentPath, src || "");
                        if (target && filePaths.has(target)) return <button type="button" className="skill-package-inline-file" onClick={() => onNavigate(target)}><FileImage className="size-4" />{alt || target}</button>;
                        return <span className="skill-package-inline-missing">{alt || src || "图片"}</span>;
                    },
                }}
            >{source}</ReactMarkdown>
        </article>
    );
}

function buildSkillTree(files: SkillPackageFile[]): DataNode[] {
    type MutableNode = DataNode & { children?: MutableNode[]; file?: SkillPackageFile };
    const roots: MutableNode[] = [];
    const folders = new Map<string, MutableNode>();
    for (const file of files) {
        const parts = file.path.split("/");
        let children = roots;
        let prefix = "";
        parts.forEach((part, index) => {
            const isLeaf = index === parts.length - 1;
            prefix = prefix ? `${prefix}/${part}` : part;
            if (isLeaf) {
                children.push({ key: file.path, title: treeTitle(part, file), icon: fileIcon(file), isLeaf: true, file });
                return;
            }
            let folder = folders.get(prefix);
            if (!folder) {
                folder = {
                    key: `folder:${prefix}`,
                    title: <span className="skill-package-folder-title">{part}</span>,
                    icon: ({ expanded }) => expanded ? <FolderOpen aria-hidden="true" className="size-4" /> : <Folder aria-hidden="true" className="size-4" />,
                    children: [],
                };
                folders.set(prefix, folder);
                children.push(folder);
            }
            children = folder.children || [];
        });
    }
    return roots;
}

function treeTitle(name: string, file: SkillPackageFile): ReactNode {
    return <span className="skill-package-tree-title"><span>{name}</span><span>{formatBytes(file.size)}</span></span>;
}

function fileIcon(file: SkillPackageFile) {
    if (file.kind === "markdown" || file.kind === "text") return <FileText aria-hidden="true" className="size-3.5" />;
    if (file.kind === "code") return <FileCode2 aria-hidden="true" className="size-3.5" />;
    if (file.kind === "image") return <FileImage aria-hidden="true" className="size-3.5" />;
    return <File aria-hidden="true" className="size-3.5" />;
}

function resolveSkillPath(currentPath: string, href: string) {
    const cleanHref = href.split("#", 1)[0]?.split("?", 1)[0] || "";
    if (!cleanHref || isExternalURL(cleanHref) || cleanHref.startsWith("/")) return "";
    const base = currentPath.split("/").slice(0, -1);
    let decoded = cleanHref;
    try {
        decoded = decodeURIComponent(cleanHref);
    } catch {
        return "";
    }
    for (const segment of decoded.replaceAll("\\", "/").split("/")) {
        if (!segment || segment === ".") continue;
        if (segment === "..") base.pop();
        else base.push(segment);
    }
    return base.join("/");
}

function isExternalURL(value?: string) {
    return Boolean(value && /^(https?:|mailto:|data:)/i.test(value));
}

function sourceLabel(source: string) {
    if (source === "github") return "GitHub";
    if (source === "zip") return "ZIP 技能包";
    if (source === "builtin") return "内置技能";
    return "Markdown";
}

function formatBytes(value: number) {
    if (!value) return "0 B";
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
}
