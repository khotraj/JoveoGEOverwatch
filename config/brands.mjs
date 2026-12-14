// The 6 brands. Joveo's project id comes from env; the rest are fixed (new ids, Dec 2026).
export const BRANDS = [
  { key: 'Joveo',    tier: 'own',       color: '#5454BF', projectEnv: 'RANKSCALE_JOVEO_BRAND_ID', aliases: ['joveo'],    domains: ['joveo.com'] },
  { key: 'Phenom',   tier: 'primary',   color: '#E8692A', projectId: 'nmsU1gexhr0N4fjKFv6P', aliases: ['phenom', 'phenom people'], domains: ['phenom.com'] },
  { key: 'Juicebox', tier: 'primary',   color: '#00A887', projectId: '4zJqgoMtERw7ozwL76CH', aliases: ['juicebox', 'juicebox ai', 'peoplegpt'], domains: ['juicebox.ai', 'juicebox.work'] },
  { key: 'Metaview', tier: 'primary',   color: '#D99500', projectId: 'nmoYRpz6IN5ETB5BOYLE', aliases: ['metaview', 'metaview ai'], domains: ['metaview.ai'] },
  { key: 'Appcast',  tier: 'secondary', color: '#D9629A', projectId: '8fqtBGjtpJlRwm6QlwWK', aliases: ['appcast'],   domains: ['appcast.io'] },
  { key: 'Radancy',  tier: 'secondary', color: '#3E8FD6', projectId: 'hEFCSlwF6garboMN6W1k', aliases: ['radancy'],   domains: ['radancy.com'] },
];
export const ENGINES = ['chatgpt_gui', 'google_ai_overview', 'google_ai_mode_gui', 'bing_ai_mode_gui'];
export const ENGINE_LABEL = { chatgpt_gui: 'ChatGPT', google_ai_overview: 'AI Overview', google_ai_mode_gui: 'AI Mode', bing_ai_mode_gui: 'Bing AI Mode' };
export const RANK_STEP = 15; // Visibility: w(rank) = max(0, 1 - (rank-1)/RANK_STEP)
