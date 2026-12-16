import { createRouter, createWebHashHistory } from 'vue-router'
import Dashboard from './views/Dashboard.vue'
import Videos from './views/Videos.vue'
import Curves from './views/Curves.vue'
import Diagnose from './views/Diagnose.vue'
import ScoreView from './views/ScoreView.vue'
import WeightView from './views/WeightView.vue'
import Positioning from './views/Positioning.vue'
import Compliance from './views/Compliance.vue'
import Knowledge from './views/Knowledge.vue'
import Connect from './views/Connect.vue'
import SettingsView from './views/SettingsView.vue'

export const routes = [
  { path: '/', name: 'dashboard', component: Dashboard, meta: { title: '概览', desc: '' } },
  { path: '/videos', name: 'videos', component: Videos, meta: { title: '作品数据', desc: '逐条拆解，按指标定位问题' } },
  { path: '/curves', name: 'curves', component: Curves, meta: { title: '数据曲线', desc: '播放、跳出、完播三条走势与观众留存' } },
  { path: '/diagnose', name: 'diagnose', component: Diagnose, meta: { title: '前 5 秒诊断', desc: '从 2 秒跳出到完播，找出人是在第几秒走的' } },
  { path: '/score', name: 'score', component: ScoreView, meta: { title: '月度评分', desc: '15 项指标、4 个维度，按评分表算分并给出整改动作' } },
  { path: '/weight', name: 'weight', component: WeightView, meta: { title: '账号权重', desc: '六个支点，解释分数是怎么来的' } },
  { path: '/positioning', name: 'positioning', component: Positioning, meta: { title: '账号定位', desc: '系统认为你是谁，和你以为的一样吗' } },
  { path: '/compliance', name: 'compliance', component: Compliance, meta: { title: '合规检测', desc: '隐性违规自查与改写建议' } },
  { path: '/knowledge', name: 'knowledge', component: Knowledge, meta: { title: '运营知识库', desc: '能被执行、能被验证的规则' } },
  { path: '/connect', name: 'connect', component: Connect, meta: { title: '数据源', desc: '登录、同步、接口与更新' } },
  { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '设置', desc: '更新源、语义检测与本地数据' } }
]

export const router = createRouter({
  history: createWebHashHistory(),
  routes
})
