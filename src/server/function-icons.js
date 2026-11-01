/** Shared visual enhancement for server and React controls; never changes labels or actions. */
(() => {
  const shapes = {
    add:'<path d="M12 5v14M5 12h14"/>',
    users:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2m2-16a3 3 0 0 1 0 6m2 10v-2a6 6 0 0 0-3-5"/>',
    chat:'<path d="M21 11a8 8 0 0 1-8 8H7l-5 3 2-6a8 8 0 0 1-1-5 8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z"/>',
    file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h6"/>',
    car:'<path d="m5 6-2 6v6h18v-6l-2-6ZM3 12h18M5 18v3m14-3v3M6 15h2m8 0h2"/>',
    settings:'<path d="M4 7h16M4 17h16M8 4v6m8 4v6"/>',
    search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    refresh:'<path d="M20 7a8 8 0 0 0-13-3L3 8m0-5v5h5m-4 9a8 8 0 0 0 13 3l4-4m0 5v-5h-5"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',
    edit:'<path d="m15 5 4 4M4 20l4-1L21 6l-4-4L4 15Z"/>',
    send:'<path d="m22 2-7 20-4-9-9-4Zm0 0L11 13"/>',
    save:'<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2ZM7 3v6h10V3M7 21v-8h10v8"/>',
    trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
    upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
    download:'<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    play:'<path d="m8 4 12 8-12 8Z"/>',
    pause:'<path d="M8 4v16M16 4v16"/>',
    goal:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12 22 2"/>',
    back:'<path d="m12 5-7 7 7 7M5 12h15"/>',
    view:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };
  const rules = [
    [/删除|移除|归档|勿扰/,'trash'],[/取消|关闭|退回|拒绝|清除/,'close'],[/返回|上一/,'back'],
    [/添加|新增|新建|创建/,'add'],[/上传|导入/,'upload'],[/下载|导出/,'download'],
    [/保存/,'save'],[/编辑|修改|修订|起草|生成|撰写/,'edit'],[/审批|审核|确认|核对|完成|登记/,'check'],
    [/发送|发布/,'send'],[/暂停|停止/,'pause'],[/运行|执行|启动|继续|安排工作|重试/,'play'],
    [/检测|刷新|同步|重新加载|复检/,'refresh'],[/搜索|筛选|研究/,'search'],[/目标/,'goal'],
    [/对话|回复|消息|接管|私信/,'chat'],[/车型|车辆/,'car'],[/内容|笔记|草稿/,'file'],
    [/账号|客户|线索|负责人|分配/,'users'],[/设置|配置|管理/,'settings'],[/排期|预约|记录/,'clock'],[/查看|详情|预览|展开|更多/,'view'],
  ];
  const selector = '.btn,button[data-slot="button"],a[data-slot="button"],[role="tab"],main nav.toolbar>a,main summary';
  function enhance(scope) {
    const controls = [...(scope.matches?.(selector) ? [scope] : []), ...scope.querySelectorAll(selector)];
    for (const control of controls) {
      if (control.querySelector('svg') || control.matches('.icon-btn,[aria-label="说明"],.hint summary') || control.closest('.connection-indicator')) continue;
      const text = control.textContent.trim();
      const kind = rules.find(([pattern]) => pattern.test(text))?.[1];
      if (!kind) continue;
      const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
      for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:'15',height:'15',fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) icon.setAttribute(key,value);
      icon.classList.add('function-icon');
      icon.style.cssText='display:inline-block;vertical-align:-2px;flex-shrink:0;pointer-events:none;background:none;border:0;border-radius:0';
      if (!getComputedStyle(control).display.includes('flex')) icon.style.marginRight='7px';
      icon.innerHTML=shapes[kind];
      control.prepend(icon);
    }
  }
  enhance(document);
  new MutationObserver(records => {
    const roots = new Set();
    for (const record of records) {
      if (record.target instanceof Element && !record.target.closest('svg')) roots.add(record.target);
    }
    for (const root of roots) enhance(root);
  }).observe(document.body,{childList:true,subtree:true});
})();
