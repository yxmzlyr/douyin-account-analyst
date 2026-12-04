/** 曲线组件与页面共用的数据集定义：`<script setup>` 里不能写 export，单独放一个文件 */
export interface CurveSeries {
  label: string
  data: (number | null)[]
  /** 取色角色：正文墨色 / 强调金 / 警示陶土 / 健康绿 */
  tone?: 'ink' | 'accent' | 'signal' | 'good' | 'muted'
  axis?: 'y' | 'y1'
  dash?: boolean
  fill?: boolean
  /** 只画点不画线：用来在曲线上标出后台真实节点 */
  pointsOnly?: boolean
}
