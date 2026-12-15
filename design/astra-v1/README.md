# Astra UI 探索预览

此目录是账号分析工作台的三套静态界面方向，尚未接入现役应用。

- `preview.html` 可在浏览器中打开并切换三套布局。
- `preview-studio.png` 为创作者工作室方向，采用顶部导航与内容优先的浅色首页。
- `preview-focus.png` 为行动工作台方向，采用左侧导航与优先级任务区。
- `preview-signal.png` 为专业分析台方向，采用窄图标栏与深色数据视图。

画面中的指标和作品为演示数据，仅用于比较布局。字号、色彩与组件间距是本轮视觉稿参数，落地时需按窗口尺寸和真实数据再校准。

## 设计资源

- [UI UX Pro Max Skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) 是公开的 UI/UX 设计技能。本轮依照其流程查询了设计系统，匹配到「Data-Dense Dashboard」风格，适合数据密集型分析台。它返回的页面模板与本项目首页场景不符，因此布局沿用项目实际的信息结构，没有照搬该模板。Vue 技术栈查询没有返回匹配项，也没有因此改动代码栈。
- [Figma Community Plugins](https://www.figma.com/community/plugins) 可查找图表、图标和自动布局类插件。页面上展示了 Bento grid builder，社区也提供第三方图表插件。本项目原生使用 Vue、Chart.js 和现有图标组件，因此预览不依赖额外插件，也没有改动项目依赖。

## 当前范围

本轮只增加预览原型，没有覆盖现役 UI、多皮肤切换或应用逻辑。
