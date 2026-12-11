"use strict";
// 本地交互原型：不请求 vetra API 或媒体供应商。
const $ = (selector, root = document) => root.querySelector(selector);
const icons = {
  spark:'<path d="m12 3 2.8 6.2L21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z"/>',
  grid:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L4 21"/>',
  video:'<rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 10 5-3v10l-5-3"/>',
  up:'<path d="M12 19V5m-6 6 6-6 6 6"/>', down:'<path d="m6 9 6 6 6-6"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>', check:'<path d="m5 12 4 4L19 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  loader:'<path d="M21 12a9 9 0 1 1-9-9"/>', close:'<path d="m6 6 12 12M6 18 18 6"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  edit:'<path d="m15 4 5 5M4 20l5-1L21 7l-5-5L4 14v6Z"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v.2"/>',
  alert:'<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3v.1"/>',
  refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 6a8 8 0 0 1 13 3M5 15a8 8 0 0 0 13 3"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  paperclip:'<path d="m8 14 7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7L14 2m-7 9 7-7"/>',
  folder:'<path d="M3 7V4h7l3 3h8v13H3V7Z"/>',
  stop:'<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/>',
  play:'<path d="m8 4 12 8-12 8Z"/>',
  expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  settings:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  wifi:'<path d="M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0M9 16a5 5 0 0 1 6 0M12 20v.1"/>'
};
$('#icons').innerHTML = Object.entries(icons).map(([name, path]) => '<symbol id="i-' + name + '" viewBox="0 0 24 24">' + path + '</symbol>').join('');
const icon = (name, cls = '') => '<svg aria-hidden="true" class="' + cls + '"><use href="#i-' + name + '"/></svg>';
document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const scenes = {
  image:{tab:'图片创作',title:'《余烬》视觉开发',history:'余烬 · 概念图与角色',default:'ready',stages:[['draft','待确认草稿'],['submitted','提交中'],['queued','排队中'],['generating','生成中'],['fetching','取回结果'],['saving','保存资源'],['ready','作品就绪'],['partial','多图部分失败'],['preview_error','图片预览失败'],['cancel_request','取消待回执'],['cancelled','取消已确认']]},
  video:{tab:'视频生成',title:'《余烬》首支预告',history:'余烬 · 镜头运动',default:'generating',stages:[['draft','待确认视频'],['queued','供应商排队'],['generating','视频生成中'],['fetching','下载原片'],['saving','保存原片'],['compatibility','准备兼容预览'],['ready','视频就绪'],['play_error','播放失败'],['cancel_request','取消与完成竞争'],['cancelled','取消已确认']]},
  process:{tab:'处理与补充',title:'《余烬》创作讨论',history:'余烬 · 分镜与补充',default:'working',stages:[['waiting','等待助手响应'],['working','公开处理过程'],['question','需要澄清'],['supplement','已接收补充'],['stopped','助手已停止'],['complete','回复完成']]},
  error:{tab:'异常与恢复',title:'任务恢复与结果保留',history:'异常 · 不重复生成',default:'unknown',stages:[['unknown','提交结果未知'],['offline','断线，任务仍运行'],['download','结果下载失败'],['storage','资源保存失败'],['preview','预览加载失败'],['provider','供应商生成失败'],['input','附件与输入失败'],['catalog','全部错误类型']]}
};
const images = [
  {src:'assets/environment.webp',name:'01 · 环境概念',alt:'黄绿色雾气中巨大的工业建筑与前景人物形成尺度对比'},
  {src:'assets/character.webp',name:'02 · 角色概念',alt:'昏暗工厂中的白胡子机械师，身后站着机器人'}
];
let stored = {}; try { stored = JSON.parse(sessionStorage.getItem('vetra-agent-ui-prototype') || '{}') } catch {}
const state = Object.assign({scene:'image',stage:'ready',theme:'dark',messageCompletedAt:null,startedAt:Date.now()-84000,phaseAt:Date.now()-52000,notes:false,messages:[],attachment:false,question:'a',questionAnswer:null,input:''},stored);
function settledDemo(scene,stage){return scene!=='process'||['complete','stopped'].includes(stage)}
if(!stored.scene&&settledDemo(state.scene,state.stage))state.messageCompletedAt=new Date().toISOString();
if(!scenes[state.scene] || !scenes[state.scene].stages.some(pair => pair[0] === state.stage)){state.scene='image';state.stage='ready'}
let composing = false, toastTimer, phaseTimer;
function persist(){try{sessionStorage.setItem('vetra-agent-ui-prototype',JSON.stringify({...state,input:$('#input').value}))}catch{}}
function fmt(seconds){const s=Math.max(0,Math.floor(seconds));return s>=60?Math.floor(s/60)+' 分 '+String(s%60).padStart(2,'0')+' 秒':s+' 秒'}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3400)}
function user(message,extra=''){return '<article class="message user" aria-label="用户消息"><div class="bubble">'+escapeHtml(message)+'</div>'+extra+'</article>'}
function assistant(content){return '<article class="message assistant" aria-label="助手消息"><div class="assistant-name">'+icon('spark')+'vetra</div>'+content+'</article>'}
function messageTime(completedAt){if(!completedAt||!Number.isFinite(Date.parse(completedAt)))return '';const date=new Date(completedAt);return '<time class="message-time" datetime="'+date.toISOString()+'" title="演示回复结束时间">'+date.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})+'</time>'}
function copy(content){return '<div class="copy">'+content+'</div>'}
function copyAction(){return '<button class="icon-btn" data-action="copy" aria-label="复制回复" title="复制回复">'+icon('copy')+'</button>'}
function actions(force=false,completedAt=state.messageCompletedAt){return !force&&state.scene!=='error'&&['ready','partial','preview_error','play_error'].includes(state.stage)?'':'<div class="turn-actions">'+copyAction()+messageTime(completedAt)+'</div>'}
function process(running=false){return '<details class="process"><summary>'+icon(running?'loader':'check',running?'spin':'')+(running?'正在整理创作方向':'已整理创作方向')+(running?'<span data-phase-time></span>':'<span>8 秒</span>')+icon('chevron','chevron')+'</summary><div class="process-body"><div class="process-item">'+icon('check')+'<span>读取项目风格参考</span><small>已完成</small></div><div class="process-item">'+icon(running?'loader':'check',running?'spin':'')+'<span>'+(running?'整理镜头方向':'形成镜头草稿')+'</span><small>'+(running?'进行中':'已完成')+'</small></div><p class="process-note">公开处理摘要：先确定环境尺度，再保持人物与光线一致。仅展示可公开的处理和工具事件。</p></div></details>'}
function imageTile(index){const item=images[index];return '<figure class="media"><button class="image-open" data-action="image" data-index="'+index+'" aria-label="查看'+item.name+'大图"><img src="'+item.src+'" alt="'+item.alt+'" width="1280" height="720"><span class="image-zoom">'+icon('expand')+'</span></button></figure>'}
function resultActions(kind){return '<div class="artifact-actions" role="group" aria-label="作品操作"><div class="artifact-commands">'+copyAction()+'<button class="icon-btn" aria-label="继续修改" title="继续修改" data-action="'+(kind==='image'?'edit':'edit-video')+'">'+icon('edit')+'</button>'+(kind==='image'?'<button class="icon-btn" aria-label="生成视频" title="生成视频" data-action="to-video">'+icon('video')+'</button>':'')+'<a class="icon-btn" aria-label="下载" title="下载" href="'+(kind==='image'?images[0].src:'assets/sequence.mp4')+'" download>'+icon('download')+'</a><button class="icon-btn" aria-label="添加到画布" title="添加到画布" data-action="canvas">'+icon('grid')+'</button><button class="icon-btn" aria-label="更多" title="更多" data-action="more-artifact">'+icon('more')+'</button></div>'+messageTime(state.messageCompletedAt)+'</div>'}
function draft(kind){const video=kind==='video';return '<section class="draft" aria-label="'+(video?'视频':'图片')+'生成确认"><div class="draft-head"><div><h3>'+(video?'准备生成视频':'准备生成两张图片')+'</h3><small>草稿已保存，等待确认</small></div></div><div class="draft-facts"><span>16:9</span><span>'+(video?'6 秒 · 环境图为参考':'2 张 · 环境与角色')+'</span></div><p class="small muted">'+(video?'镜头缓慢推进，薄雾流动，保持原图色调。':'低饱和冷绿与暗金色，工业遗迹和机械师。')+'</p><details class="meta"><summary>查看提示词与参数 '+icon('chevron','chevron')+'</summary><p>'+(video?'以环境概念图为首帧，镜头缓慢推进，雾气自然流动。':'电影概念设计：工业遗迹和机械师，统一光线与色调。')+'</p><button class="text-btn" data-action="edit-prompt">修改提示词</button></details><footer><small>演示确认，不生成、不扣费</small><button class="btn primary" data-action="confirm">确认演示生成</button></footer></section>'}
const phaseCopy={submitted:['正在提交任务','等待创建回执。收到回执前，不会重复提交。'],queued:['已进入队列','供应商已接纳任务，正在等待处理。'],generating:['正在生成','供应商正在处理，完成后会取回并保存结果。'],fetching:['正在取回结果','供应商已返回作品，正在下载原始文件。'],saving:['正在保存资源','原始文件已取回，正在保存到作品库。'],compatibility:['原片已保存，正在准备预览','正在处理浏览器可播放的版本，无需重新生成。'],cancel_request:['正在核对取消结果','取消请求已发出，等待任务的最终回执。'],offline:['视频任务状态暂不可得','最后确认：供应商生成中。断线期间不推断完成或失败。']};
function task(kind){const video=kind==='video',phase=phaseCopy[state.stage]||phaseCopy.generating;return '<section class="task" aria-label="'+(video?'视频':'图片')+'任务状态"><div class="status-head"><h3>'+phase[0]+(state.stage==='generating'?(video?'视频':'图片'):'')+'</h3><span class="status-dot" aria-hidden="true"></span></div><div class="status-visual '+(video?'video-status':'')+'" aria-hidden="true"><div class="status-grid"></div></div><div class="status-foot"><span>'+(state.stage==='offline'?'最后确认：生成中 · 等待重连':state.stage==='cancel_request'?'等待最终回执':'已等待 <span data-total-time></span>')+'</span><button class="status-more" data-action="task-details">查看详情 '+icon('chevron')+'</button></div></section>'}
function imageScene(){let content='';if(state.stage==='draft')content=copy('<p>我整理了环境和角色两张图的方向。确认后开始生成。</p>')+draft('image');else if(['ready','partial','preview_error'].includes(state.stage)){let second=imageTile(1);if(state.stage==='partial')second='<figure class="media"><div class="pending-tile">'+icon('alert')+'<strong>第 2 张生成失败</strong><button class="text-btn" data-action="retry-one">重新生成这张</button></div></figure>';if(state.stage==='preview_error')second='<figure class="media"><div class="pending-tile">'+icon('image')+'<strong>第 2 张暂时无法预览</strong><button class="text-btn" data-action="reload-preview">重新加载预览</button></div></figure>';content='<div class="media-grid">'+imageTile(0)+second+'</div><p class="result-caption">'+(state.stage==='partial'?'第 1 张已保存 · 第 2 张失败':state.stage==='preview_error'?'两张已保存 · 第 2 张预览失败':'两张概念图 · 示例素材')+'</p>'+resultActions('image')}else if(state.stage==='cancelled')content='<div class="quiet-notice">任务已取消。草稿仍在。<button class="text-btn" data-action="restore-draft">返回草稿</button></div>';else{content=task('image');if(state.stage==='cancel_request')content+='<div class="race-controls"><button data-action="race-complete">演示完成回执先到</button><button data-action="race-cancel">演示取消已确认</button></div>'}return user('为《余烬》做两张概念图：薄雾里的工业遗迹，以及工厂中的机械师。')+assistant(content+actions())}
function videoPlayer(){return '<div class="video-wrap"><video id="sample-video" src="assets/sequence.mp4" poster="assets/environment.webp" preload="metadata" playsinline controls aria-label="现有样片，非本次生成"></video><button class="video-overlay" data-action="play" aria-label="播放示例视频"><span class="play">'+icon('play')+'</span><span class="video-caption"><strong>《余烬》· 镜头样片</strong><small>仓库现有示例视频，非本次生成</small></span></button></div>'}
function videoScene(){const ref='<div class="ref-preview"><img src="assets/environment.webp" alt="环境概念图参考"><span>引用环境概念图</span></div>';let content='';if(state.stage==='draft')content=copy('<p>这个镜头可以从环境图缓慢推进。</p>')+draft('video');else if(['ready','play_error'].includes(state.stage)){const player=state.stage==='ready'?videoPlayer():'<div class="pending-tile video-failure">'+icon('video')+'<strong>预览暂时无法播放</strong><span>原片已保存</span><button class="text-btn" data-action="reload-video">重新加载预览</button></div>';content='<section class="video-result">'+player+'<p class="result-caption">原片已保存 · <span id="video-metadata">正在读取时长</span> · 示例素材</p>'+resultActions('video')+'</section>'}else if(state.stage==='cancelled')content='<div class="quiet-notice">视频任务已取消。草稿仍在。<button class="text-btn" data-action="restore-draft">返回草稿</button></div>';else{content=task('video');if(state.stage==='compatibility')content+='<a class="text-btn" href="assets/sequence.mp4" download>下载原片</a>';if(state.stage==='cancel_request')content+='<div class="race-controls"><button data-action="race-complete">演示完成回执先到</button><button data-action="race-cancel">演示取消已确认</button></div>'}return user('把环境图做成一个缓慢推进的镜头，保留雾气和电影感。',ref)+assistant(content+actions())}
function processScene(){
  const completed=state.stage==='complete';let content='';
  if(state.stage==='waiting')content='<div class="waiting">'+icon('loader','spin')+'<span>等待助手响应</span><span data-phase-time></span></div>';
  else{
    content=(completed?'':process(state.stage==='working'))+copy('<p>先用环境、人物、冲突三个镜头建立世界观。</p>');
    if(!completed)content+='<details class="plan"><summary>查看计划 · '+(state.stage==='stopped'?'本轮已中断':'进行中')+icon('chevron','chevron')+'</summary><ol><li>确定开场情绪与视觉参考</li><li>整理三个镜头的构图与运动</li><li>确认后准备生成草稿</li></ol></details>';
    if(state.stage==='question')content+='<section class="question"><h3>开场更希望观众感受到什么？</h3><p class="small muted">这会影响镜头节奏。</p>'+[['a','压迫与未知','先看遗迹，再发现人物'],['b','孤独中的温度','先贴近人物，再揭示世界']].map(([id,title,sub])=>'<button class="question-option" data-action="question-option" data-value="'+id+'" aria-pressed="'+(state.question===id)+'"><span class="radio"></span><span>'+title+'<small class="muted" style="display:block">'+sub+'</small></span></button>').join('')+'<footer><button class="btn primary" data-action="answer-question">继续整理</button><button class="text-btn" data-action="custom-question">补充说明</button></footer></section>';
    if(state.stage==='stopped')content+='<p class="quiet-notice">本轮回复已停止。已输出内容保留。</p>';
    if(state.stage==='supplement')content+='<p class="quiet-notice">补充要求已接收，尚未应用到当前方案。</p>';
    if(completed&&state.questionAnswer)content='<p class="quiet-notice">已选择：'+escapeHtml(state.questionAnswer)+'</p>'+content;
  }
  return user('帮我想想《余烬》的开场，先不用生成画面。')+assistant(content+(assistantRunning()?'':actions()));
}
const errorCatalog=[['输入 / 上传','缺少内容或附件未传完','保留输入与成功附件','修改输入 / 重新上传失败文件'],['模型配置 / 鉴权','模型配置不可用或凭据失效','保留草稿','检查配置 / 更新凭据'],['额度 / 限流','额度不足或请求过于频繁','保留草稿与原回执','查看额度 / 稍后核对状态'],['内容限制','请求未通过渠道内容检查','保留可用结果','修改提示词后重新确认'],['工具 / 助手轮次','操作或本轮回复未完成','保留已完成操作与正文','重新读取 / 继续本轮'],['供应商 / 提交未知','生成失败或无法确认是否提交','保留回执，不重复提交','核对原回执 / 再确认新生成'],['下载 / 入库','作品已有，取回或保存未完成','保留供应商结果与暂存文件','重新下载 / 重试保存'],['图片 / 视频预览','浏览器无法显示当前预览','保留原图与原片','重新加载 / 兼容预览'],['取消 / 恢复','取消未确认或历史恢复失败','按最终回执保留完成产物','查询最终状态 / 重新读取历史']];
function errorCard(title,reason,action,label,detail){return '<section class="error-card"><div class="error-head">'+icon('alert')+'<h3>'+title+'</h3></div><p>'+reason+'</p><button class="text-btn" data-action="'+action+'">'+label+' '+icon('chevron')+'</button><details><summary>诊断详情 '+icon('chevron','chevron')+'</summary><code>'+detail+'\n示例诊断，不含密钥或真实供应商数据。</code></details></section>'}
function errorScene(){let content='';switch(state.stage){case'unknown':content=errorCard('尚不能确认是否已提交','连接在提交后中断。原任务可能已经被接纳；提示词与操作标识已保留。','verify-receipt','核对原提交回执','阶段：submission_unknown\n操作标识：DEMO-OP-001\n超时不等于供应商失败。');break;case'offline':content=task('video')+'<button class="text-btn" data-action="reconnect">重新连接并核对</button>';break;case'download':content=errorCard('作品已生成，但下载未完成','供应商已经返回作品。下载时连接中断，原任务与结果地址已保留。','retry-download','重新下载结果','阶段：fetching_failed\n原任务：DEMO-TASK-001\n只重做下载，不创建新生成任务。');break;case'storage':content=errorCard('文件已取回，但还未保存到作品库','原始文件已暂存。资源索引写入失败，暂时不能显示“已保存”。','retry-save','重试保存到作品库','阶段：storage_failed\n暂存文件已保留');break;case'preview':content='<div class="media-grid">'+imageTile(0)+'<div class="pending-tile">'+icon('image')+'<strong>图片暂时无法显示</strong><small>原图已保留，无需重新生成。</small><button class="btn" data-action="reload-error-preview">重新加载预览</button></div></div>';break;case'provider':content=errorCard('供应商未完成这次生成','原任务已失败，草稿仍保留。再次生成会创建新任务，真实产品可能再次计费。','regenerate','检查草稿并重新确认','阶段：provider_failed\n原任务：DEMO-TASK-002');break;case'input':content='<div class="callout error-box">'+icon('alert')+'<div><strong>参考图.png · 上传中断</strong><p class="sub">文字与其他附件已保留。重新上传这个文件，或移除后继续。</p><div class="row"><button class="text-btn" data-action="retry-upload">重新上传此文件</button><button class="text-btn" data-action="remove-failed-upload">移除失败文件</button></div></div></div>';break;case'catalog':content=copy('<p>错误要对应真实阶段，操作名称要说明究竟恢复哪一步。</p>')+'<div class="table-scroll"><table class="error-table"><thead><tr><th>错误类型</th><th>用户理解</th><th>结果保留</th><th>恢复操作</th></tr></thead><tbody>'+errorCatalog.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';break}return user('刚才好像断开了，还在生成吗？不要重复扣费。')+assistant(content+actions())}
function additional(){return state.messages.map(m=>m.role==='user'?user(m.text,m.supplement?'<div class="ack">'+icon('check')+'已接收补充要求 · 尚未确认应用</div>':''):assistant(copy('<p>'+escapeHtml(m.text)+'</p>')+actions(true,m.completedAt||null))).join('')}
function renderNotes(){const notes={image:['图片','完成后让作品先出现；参数收起，每次助手回复的结束时间位于操作按钮右侧；后台生成阶段变化不改写该时间，精确到秒。多图失败只标记失败的那张。'],video:['视频','等待时只说真实阶段。完成后直接显示封面和播放；原片下载在操作中。'],process:['处理','运行中只保留一行可展开的真实处理记录；正常结束后隐藏过程和已完成的执行计划，只留下正式结果和操作。'],error:['异常','错误放在原任务位置；先说明保留了什么，再给唯一合适的操作。']}[state.scene];$('#design-notes').innerHTML='<div class="notes-header"><h2>设计说明</h2><button class="icon-btn" data-action="notes" aria-label="关闭设计说明">'+icon('close')+'</button></div><p class="small muted">交互原型 · 非产品界面</p><h3>'+notes[0]+'</h3><p>'+notes[1]+'</p><div class="note-box"><strong>层级原则</strong><p>正文或作品 → 一行状态 → 可展开的证据。操作只保留当前最需要的，其余收进菜单。</p></div><h3>切换示例</h3><p>上方可切换图片、视频、处理和异常；阶段选择器只用于设计评审。所有任务与回执均为演示。</p><button class="btn" data-action="theme">切换'+(state.theme==='dark'?'浅色':'深色')+'主题</button>'}
function assistantRunning(){return state.scene==='process'&&['waiting','working','supplement'].includes(state.stage)}
function syncSend(){const input=$('#input').value.trim(),running=assistantRunning();$('#send').innerHTML=icon(running&&!input?'stop':'up');$('#send').setAttribute('aria-label',running&&!input?'停止本轮回复':running?'发送补充要求':'发送消息');$('#send').disabled=!input&&!running;$('#input').placeholder=running?'补充当前要求…':'发送消息…';$('#composer-note').textContent=running?'补充要求会先标记已接收':'演示界面 · 不提交真实任务'}
function renderAttachments(){const target=$('#attachments');target.hidden=!state.attachment;target.innerHTML=state.attachment?'<div class="attachment"><img src="assets/environment.webp" alt="已引用环境概念示例"><span>环境概念 · 已引用</span><button type="button" data-action="remove-attachment" aria-label="移除引用">'+icon('close')+'</button></div>':''}
function updateClocks(){document.querySelectorAll('[data-total-time]').forEach(el=>el.textContent=fmt((Date.now()-state.startedAt)/1000));document.querySelectorAll('[data-phase-time]').forEach(el=>el.textContent=fmt((Date.now()-state.phaseAt)/1000))}
function updateJump(){const el=$('#scroll');$('#jump').hidden=el.scrollHeight-el.scrollTop-el.clientHeight<100}
function latest(){const el=$('#scroll');el.scrollTo({top:el.scrollHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}
function initVideo(){const video=$('#sample-video');if(!video)return;const meta=()=>{const target=$('#video-metadata');if(target)target.textContent=(Number.isFinite(video.duration)?fmt(video.duration):'时长待读取')+' · '+(video.videoWidth||'—')+' × '+(video.videoHeight||'—')};video.addEventListener('loadedmetadata',meta);if(video.readyState>=1)meta();video.addEventListener('play',()=>{const overlay=$('.video-overlay');if(overlay)overlay.hidden=true});video.addEventListener('ended',()=>{const overlay=$('.video-overlay');if(overlay)overlay.hidden=false});video.addEventListener('error',()=>toast('示例视频读取失败。可重新加载预览。'))}
function render(keepScroll=false){const oldTop=$('#scroll').scrollTop;document.documentElement.dataset.theme=state.theme;$('#title').textContent=scenes[state.scene].title;$('#demo-current').textContent=scenes[state.scene].tab;$('#scene-tabs').innerHTML=Object.entries(scenes).map(([key,scene])=>'<button class="tab" role="tab" id="tab-'+key+'" aria-controls="thread" aria-selected="'+(state.scene===key)+'" tabindex="'+(state.scene===key?'0':'-1')+'" data-action="scene" data-scene="'+key+'">'+scene.tab+'</button>').join('');$('#history').innerHTML=Object.entries(scenes).map(([key,scene])=>'<button data-action="scene" data-scene="'+key+'" aria-pressed="'+(state.scene===key)+'">'+scene.history+'</button>').join('');$('#stage-select').innerHTML=scenes[state.scene].stages.map(([key,label])=>'<option value="'+key+'" '+(state.stage===key?'selected':'')+'>'+label+'</option>').join('');$('#thread').setAttribute('aria-labelledby','tab-'+state.scene);$('#thread').innerHTML='<div class="date-divider">今天 · 演示会话</div>'+({image:imageScene,video:videoScene,process:processScene,error:errorScene}[state.scene])()+additional();$('#connection').hidden=!(state.scene==='error'&&state.stage==='offline');$('#connection').innerHTML=icon('wifi')+'连接已断开 · 任务状态可能仍在更新 <button data-action="reconnect">重新连接</button>';$('#notes-toggle').setAttribute('aria-expanded',String(state.notes));$('#design-notes').hidden=!state.notes;renderNotes();renderAttachments();syncSend();updateClocks();initVideo();$('#scroll').scrollTop=keepScroll?oldTop:0;persist();updateJump()}
function setScene(scene,stage){clearTimeout(phaseTimer);state.scene=scene;state.questionAnswer=null;state.stage=stage||scenes[scene].default;state.messageCompletedAt=settledDemo(scene,state.stage)?new Date().toISOString():null;state.startedAt=Date.now()-(['generating','offline'].includes(state.stage)?84000:0);state.phaseAt=Date.now();state.messages=[];$('#app').classList.remove('sidebar-open');render()}
function setStage(stage,options={}){clearTimeout(phaseTimer);state.stage=stage;state.messageCompletedAt=settledDemo(state.scene,stage)?(state.messageCompletedAt||new Date().toISOString()):null;state.phaseAt=Date.now();if(options.fresh)state.startedAt=Date.now();render(Boolean(options.keepScroll));if(options.toast)toast(options.toast)}
function showDialog(title,body,footer=''){const dialog=$('#dialog');dialog.innerHTML='<div class="dialog-head"><h2 id="dialog-title">'+title+'</h2><span class="spacer"></span><button class="icon-btn" data-action="close-dialog" aria-label="关闭弹窗">'+icon('close')+'</button></div>'+body+(footer?'<footer>'+footer+'</footer>':'');if(!dialog.open)dialog.showModal()}
function closeDialog(){if($('#dialog').open)$('#dialog').close()}
function editPrompt(video=false){showDialog(video?'修改镜头草稿':'修改图片提示词','<p>修改草稿后仍需确认。这里不会提交真实生成任务。</p><label class="field">提示词<textarea id="prompt-edit">'+(video?'镜头缓慢向工厂推进，薄雾流动，保持建筑轮廓与冷绿色调。':'电影概念设计，薄雾中的工业遗迹与老年机械师，冷绿与暗金色，16:9，保持世界观一致。')+'</textarea></label><div class="row"><label class="field" style="flex:1;margin:0">比例<select><option>16:9</option><option>9:16</option><option>1:1</option></select></label><span class="small muted">保留原作品为版本 1</span></div>','<button class="btn" data-action="close-dialog">取消</button><button class="btn primary" data-action="save-prompt">保存为新草稿</button>')}
function sendMessage(){const value=$('#input').value.trim();if(!value){if(assistantRunning())setStage('stopped');return}const supplement=assistantRunning();state.messages.push({createdAt:new Date().toISOString(),role:'user',text:value,supplement});state.messages.push({completedAt:new Date().toISOString(),role:'assistant',text:supplement?'已接收补充要求，等待下一处理节点；尚未确认应用到当前方案。':/生成|画一|做一张|做两张/.test(value)?'已收到创作要求。这一步只整理提示词，不代表任务已提交。可切换到“待确认草稿”查看参数。':'已收到。真实产品会结合当前作品与版本继续处理；这个原型只体验消息与状态展示，不调用模型。'});$('#input').value='';state.attachment=false;render(true);latest()}
$('#input').value=state.input||'';
$('#composer-form').addEventListener('submit',event=>{event.preventDefault();sendMessage()});
$('#input').addEventListener('input',()=>{syncSend();persist();$('#input').style.height='auto';$('#input').style.height=Math.min(160,$('#input').scrollHeight)+'px'});
$('#input').addEventListener('compositionstart',()=>composing=true);
$('#input').addEventListener('compositionend',()=>composing=false);
$('#input').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&!composing&&event.keyCode!==229){event.preventDefault();sendMessage()}});
$('#scene-tabs').addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const keys=Object.keys(scenes),current=keys.indexOf(state.scene),next=event.key==='Home'?0:event.key==='End'?3:(current+(event.key==='ArrowRight'?1:-1)+4)%4;setScene(keys[next]);$('#tab-'+keys[next]).focus()});
$('#stage-select').addEventListener('change',event=>setStage(event.target.value,{fresh:true}));
$('#scroll').addEventListener('scroll',updateJump,{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden){const video=$('#sample-video');if(video)video.pause()}});
$('#dialog').addEventListener('click',event=>{if(event.target===$('#dialog'))closeDialog()});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-action]');if(!button||button.disabled)return;
 const action=button.dataset.action;
 switch(action){
  case 'scene':setScene(button.dataset.scene);break;
  case 'sidebar':$('#app').classList.toggle('sidebar-open');break;
  case 'home':setScene('image','draft');break;
  case 'reset':setScene(state.scene);toast('当前演示已重置，输入框内容仍保留。');break;
  case 'notes':state.notes=!state.notes;$('#design-notes').hidden=!state.notes;$('#notes-toggle').setAttribute('aria-expanded',String(state.notes));renderNotes();persist();break;
  case 'theme':state.theme=state.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=state.theme;renderNotes();persist();break;
  case 'latest':latest();break;
  case 'close-dialog':closeDialog();break;
  case 'copy':try{const reply=button.closest('.assistant');const text=[...reply.querySelectorAll('.copy,.result-caption')].map(node=>node.innerText).join('\n');await navigator.clipboard.writeText(text);toast('回复已复制。')}catch{toast('浏览器未允许复制，请选择正文后复制。')}break;
  case 'image':{const item=images[Number(button.dataset.index)||0];showDialog(item.name,'<img class="viewer-image" src="'+item.src+'" alt="'+item.alt+'"><div class="viewer-footer"><small>1280 × 720 · 仓库示例图片</small><a class="btn" href="'+item.src+'" download="'+item.name+'.webp">'+icon('download')+'下载示例原图</a><button class="btn" data-action="edit">'+icon('edit')+'继续修改</button><button class="btn primary" data-action="to-video">'+icon('video')+'转为视频</button></div>');break}
  case 'more-artifact':showDialog('任务信息','<p>模型与参数：示例配置，未请求供应商。</p><p>阶段和耗时来自任务回执；本页仅演示交互。</p>','<button class="btn" data-action="close-dialog">关闭</button>');break;
  case 'to-video':closeDialog();setScene('video','draft');state.attachment=true;renderAttachments();persist();break;
  case 'edit':editPrompt(false);break;
  case 'edit-video':editPrompt(true);break;
  case 'edit-prompt':editPrompt(state.scene==='video');break;
  case 'save-prompt':{const value=$('#prompt-edit').value.trim();if(!value){toast('请先填写提示词。');return}state.messages.push({completedAt:new Date().toISOString(),role:'assistant',text:'新草稿已保存（演示）。原作品仍为版本 1，修改还未提交生成。'});closeDialog();setStage('draft');latest();break}
  case 'confirm':setStage(state.scene==='video'?'queued':'submitted',{fresh:true});toast('开始演示任务状态，不调用模型、不扣费。');if(state.stage==='submitted')phaseTimer=setTimeout(()=>{if(state.stage==='submitted')setStage('queued')},1800);break;
  case 'discard':state.messages.push({completedAt:new Date().toISOString(),role:'assistant',text:'暂不生成，草稿仍保留。你可以继续讨论或修改参数。'});render(true);latest();break;
  case 'cancel-task':closeDialog();showDialog('取消这个媒体任务？','<p>取消请求需要等待最终回执。已经完成的结果会保留；真实供应商是否退费，以渠道规则为准。</p>','<button class="btn" data-action="close-dialog">继续等待</button><button class="btn primary" data-action="request-cancel">发送取消请求（演示）</button>');break;
  case 'request-cancel':closeDialog();setStage('cancel_request');toast('取消请求已发出，尚未确认任务已取消。');break;
  case 'race-complete':setStage('ready',{toast:'完成回执先到达，已保留作品。'});break;
  case 'race-cancel':setStage('cancelled',{toast:'取消已由供应商确认。'});break;
  case 'time':showDialog('本轮消息时间','<p>消息发送时间与助手处理耗时属于对话轮次；媒体任务的排队、生成和保存另行计时。</p><p>本演示会话没有真实服务器消息时间，避免把浏览器时钟误写成实际回执。完成消息的处理示例为 8 秒。</p>');break;
  case 'task-details':showDialog('任务详情','<p>演示回执：DEMO-001 · 当前阶段：'+escapeHtml(scenes[state.scene].stages.find(pair=>pair[0]===state.stage)?.[1]||state.stage)+'</p><p>总等待 '+fmt((Date.now()-state.startedAt)/1000)+'（演示时钟）。真实产品应按服务端回执恢复，不猜百分比或剩余时间。</p>','<button class="btn" data-action="close-dialog">关闭</button>'+(state.stage==='offline'||state.stage==='cancel_request'?'':'<button class="text-btn" data-action="cancel-task">取消任务</button>'));break;
  case 'canvas':showDialog('加入画布 · 交互演示','<p>把当前作品放入“余烬 · 视觉开发”画布，原始资源与版本关系保留。</p><div class="ref-preview"><img src="assets/environment.webp" alt="待加入的示例作品"><span>这里不写入真实画布。</span></div>','<button class="btn" data-action="close-dialog">取消</button><button class="btn primary" data-action="canvas-done">确认加入（仅演示）</button>');break;
  case 'canvas-done':closeDialog();toast('已演示确认反馈；未写入真实画布。');break;
  case 'play':{const video=$('#sample-video');try{await video.play();button.hidden=true}catch{toast('无法开始播放，可使用原生控制栏或下载样片。')}break}
  case 'reload-preview':setStage('ready',{toast:'预览已重新读取，未创建生成任务。'});break;
  case 'reload-video':setStage('ready',{toast:'重新加载示例视频预览，不重新生成。'});break;
  case 'reload-error-preview':setScene('image','ready');toast('预览已恢复，原图未改变。');break;
  case 'retry-one':showDialog('只重新生成第 2 张','<p>第 1 张成功作品会保留。真实生成会创建新任务，可能再次计费。</p><p>本原型只演示确认，不发生费用。</p>','<button class="btn" data-action="close-dialog">取消</button><button class="btn primary" data-action="retry-one-confirm">确认演示重新生成</button>');break;
  case 'retry-one-confirm':closeDialog();setStage('ready',{toast:'已演示第 2 张恢复；第 1 张保留。'});break;
  case 'restore-draft':setStage('draft');break;
  case 'question-option':state.question=button.dataset.value;render(true);break;
  case 'answer-question':state.questionAnswer=state.question==='a'?'压迫与未知':'孤独中的温度';setStage('complete');latest();break;
  case 'custom-question':$('#input').value='开场我希望…';$('#input').focus();syncSend();break;
  case 'continue':setStage('working');break;
  case 'chip':$('#input').value=button.dataset.text;$('#input').focus();syncSend();persist();break;
  case 'attach':state.attachment=true;renderAttachments();persist();toast('已添加仓库示例附件，未上传文件。');break;
  case 'remove-attachment':state.attachment=false;renderAttachments();persist();break;
  case 'assets':case 'library':showDialog(action==='assets'?'引用现有素材':'作品库 · 示例','<p>已完成作品可以作为引用资源，保留来源与版本。</p><div class="media-grid">'+imageTile(0)+imageTile(1)+'</div>','<button class="btn" data-action="close-dialog">关闭</button><button class="btn primary" data-action="reference-asset">引用环境概念</button>');break;
  case 'reference-asset':state.attachment=true;renderAttachments();persist();closeDialog();$('#input').focus();toast('已引用示例资源，未上传或生成新图片。');break;
  case 'skills':showDialog('创作技能','<p>选择技能会改变接下来的处理方向，不会直接生成媒体。</p><div class="row"><button class="btn" data-action="choose-skill">视觉开发</button><button class="btn" data-action="choose-skill">分镜设计</button><button class="btn" data-action="choose-skill">镜头提示词</button></div>');break;
  case 'choose-skill':closeDialog();toast('已选择演示技能，不会触发生成。');break;
  case 'model':showDialog('模型配置 · 原型展示','<p>对话模型与图片、视频模型分别设置，避免混淆聊天与媒体生成渠道。</p><label class="field">对话模型<select><option>GPT-6.1 Sol（沿用当前界面名称）</option></select></label><label class="field">作品生成<select><option>演示配置 · 不连接供应商</option></select></label>','<button class="btn primary" data-action="close-dialog">完成</button>');break;
  case 'verify-receipt':setScene('video','generating');toast('原回执已找到（演示），没有重复提交。');break;
  case 'reconnect':setScene('video','generating');toast('连接恢复（演示），沿用原任务；没有重新生成。');break;
  case 'retry-download':setScene('video','fetching');toast('只重新下载原任务结果，不创建新生成任务。');break;
  case 'retry-save':setScene('video','saving');toast('只重试保存，保留原始文件。');break;
  case 'regenerate':setScene('image','draft');toast('先检查草稿并重新确认，再创建新任务。');break;
  case 'retry-upload':setScene('image','draft');state.attachment=true;renderAttachments();toast('失败附件恢复（演示），文字与成功附件保留。');break;
  case 'remove-failed-upload':state.messages.push({completedAt:new Date().toISOString(),role:'assistant',text:'失败文件已移除（演示）。输入文字与其他内容保留。'});render(true);latest();break;
 }
});
render();setInterval(updateClocks,1000);
