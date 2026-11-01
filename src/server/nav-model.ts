/**
 * The console's one navigation, rendered by both shells (server pages in render.ts, the React workspace in
 * frontend/src/main.jsx). Grouped by the day's work. Routes that lost their own entry stay reachable and light up
 * the entry they now live under: 经营目标 under 工作台, 执行分工 under 设置, 系统记录 under 运行记录. There is no
 * 待我处理 page: what waits for a person is done where it lives (对话, 内容日历), and those entries carry the counts.
 */
export type NavKey = 'workspace' | 'leads' | 'conversations' | 'content' | 'vehicles' | 'accounts' | 'setup' | 'history' | 'intel';
export interface NavItem { key: NavKey; label: string; path: string; hash?: string; icon: string }
export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  { label: '今天', items: [
    { key: 'workspace', label: '工作台', path: '/workspace', hash: 'workspace', icon: 'overview' },
  ] },
  { label: '客户', items: [
    { key: 'leads', label: '线索', path: '/leads', icon: 'leads' },
    { key: 'conversations', label: '对话', path: '/conversations', icon: 'conversations' },
  ] },
  { label: '内容', items: [
    { key: 'content', label: '内容日历', path: '/content', icon: 'content' },
    { key: 'vehicles', label: '车型资料', path: '/vehicles', icon: 'vehicles' },
  ] },
  { label: '门店', items: [
    { key: 'accounts', label: '账号', path: '/accounts', icon: 'accounts' },
    { key: 'setup', label: '设置', path: '/setup', icon: 'setup' },
  ] },
  { label: '记录', items: [
    { key: 'history', label: '运行记录', path: '/workspace', hash: 'history', icon: 'system' },
    { key: 'intel', label: '研究情报', path: '/intel', icon: 'intel' },
  ] },
];

/** Which entry a server page (its `active` tab) or a workspace view lights up. */
export const NAV_ACTIVE: Record<string, NavKey> = {
  overview: 'workspace', workspace: 'workspace', attention: 'workspace', history: 'history', system: 'history',
  leads: 'leads', conversations: 'conversations', content: 'content', records: 'content', vehicles: 'vehicles',
  accounts: 'accounts', resources: 'accounts', setup: 'setup', workers: 'setup', automation: 'setup', intel: 'intel',
};

/** The page title each workspace view shows in the topbar. */
export const NAV_TITLE: Record<string, string> = Object.fromEntries(NAV_GROUPS.flatMap(g => g.items.map(i => [i.key, i.label])));
