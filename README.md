# 3D 互动圣诞树八音盒（christmas-tree）

本项目已于 2026 年 12 月 29 日完成总结并归档，后续不再维护。

项目原型取材自杭州嘉里中心圣诞树与双熊八音盒，使用 TypeScript、Three.js、Vite 与 MediaPipe 构建，运行于浏览器端（支持桌面端与移动端），于 2026 年 12 月 17 日至 12 月 25 日完成开发与上线。

## 归档与部署信息

- 源码仓库：`https://github.com/zhoudurant/christmas-tree`（源码在 `main` 分支，静态构建产物在 `gh-pages` 分支）
- 线上部署配置：Cloudflare Workers Static Assets，配置文件见 `cloudflare.config.ts`，绑定域名 `https://christmas-tree.zlx.monster`
- 归档前验证状态（2026-12-29）：`npm run typecheck` 通过，`npm test` 共 10 个测试文件、66 项单元测试全部通过

## 核心交互流程

1. **礼盒加载与音频解锁**：页面首屏呈现红绒礼盒打包动画，同时按设备能力优先加载轻量模型包并在后台静默升级高清资源。点击“打开圣诞礼物”按钮后，同步播放拆礼盒动效并在单次手势内解锁 iOS Safari 与浏览器音频上下文。
2. **滑块抖雪与逐层亮灯**：左右来回滑动底部触控滑块，驱动物理引擎带动圣诞树晃动、抖落积雪并触发雪絮粒子；继续搓动滑块可逐层点亮暖金彩灯，切换至冬夜星空场景。支持单指旋转视角、双指缩放与拖移。
3. **满灯进入星云**：在满灯夜景下停留满 10 秒且本地手势模型预加载完成后，弹出“进入星云”入口。进入后请求摄像头权限，画面仅在浏览器本地执行 21 关键点识别，不上传至任何服务器。
4. **26,000 颗粒子多形态星云**：授权摄像头后，做出握拳手势触发实景圣诞树与双熊原位粒子化聚拢，随后张手绽放为粒子圣诞树。星云支持 6 种形态切换（可通过手势或点击底部形态栏切换），并支持手势控制视角旋转与远近缩放：
   - 握拳：凝聚（`core`）
   - 张开五指：圣诞树（`tree`）
   - 剪刀手：MERRY 字样（`merry`）
   - 单手比心：立体爱心（`heart`）
   - 食指指向：雪花（`flake`）
   - 捏圆手势：花环（`wreath`）
5. **返回实景**：在星云模式下点击右上角小熊按钮可一键回到实景圣诞树开场状态。

## 技术栈与关键实现

- **前端与构建**：TypeScript 5.8、Vite 6、Vitest 3
- **3D 场景与渲染**：Three.js 0.187、WebGL2，包含程序化巴洛克柱廊圣诞树、Blender 8 骨绑定动画拱门小熊、26,000 颗粒子多形态星云、自定义 GLB 着色器与 Basis/KTX2 纹理转码
- **端侧手势识别**：`@mediapipe/tasks-vision`（`hand_landmarker.task` 与本地 WASM 资产内置在 `public/mediapipe/`），配合 One-Euro 滤波器、2D/3D 骨骼标定与状态机防抖
- **音频引擎**：Web Audio API 合成八音盒风铃与预解码循环 BGM（`src/assets/bgm-small-happiness.m4a`），兼容移动端静音开关与手势解锁
- **资产分级与缓存**：`vite.config.ts` 在构建期计算模型与 MediaPipe 文件的 SHA-256 短哈希注入前端；冷启动先加载移动快包，高配设备后台无感升级桌面高清包，回访命中缓存后直接加载高清资产

## 目录结构

```text
.
├── index.html                  # 主页面与礼盒加载层、手势预览、底部滑块及形态栏 DOM
├── cloudflare.config.ts        # Cloudflare Workers 静态站点与自定义域名配置
├── vite.config.ts              # Vite 构建配置、分包策略与资产内容哈希注入
├── package.json                # 依赖与开发、测试、构建、模型优化脚本
├── public/
│   ├── _headers                # 静态资源缓存与响应头配置
│   ├── basis/                  # Basis/KTX2 纹理转码器
│   ├── mediapipe/              # 本地手势识别模型与 WASM 运行时
│   ├── models/                 # 桌面端与 mobile/ 移动端优化后 GLB 模型
│   └── textures/               # 北欧极光星空背景贴图
├── scripts/
│   ├── optimize-glb.mjs        # GLB 模型压缩与 KTX2 纹理优化脚本
│   └── tune-physics.ts         # 滑块物理参数调优脚本
├── src/
│   ├── main.ts                 # 应用主入口、生命周期编排与交互事件绑定
│   ├── assets/                 # 随构建打包的循环背景音乐
│   ├── audio/                  # Web Audio 音效与 BGM 引擎
│   ├── engine/                 # 晃动、抖雪、亮灯与星云状态物理模拟
│   ├── gesture/                # 摄像头采样、手势分类状态机与 One-Euro 滤波
│   ├── scene3d/                # Three.js 场景、相机控制、GLB 加载、粒子雪花与星云
│   │   └── procedural/         # 程序化圣诞树、巴洛克柱廊、松针与装饰物生成
│   ├── styles/                 # 全局样式与移动端适配
│   └── ui/                     # 礼盒进度、页面覆盖层生命周期与触控滑块控制
└── tests/                      # 10 个模块的单元测试（物理、手势、星云、穿模防回归、音效等）
```

## 调试与预览参数

应用支持通过 URL 查询参数切换资产档位、渲染模式或固定机位（实现见 `src/ui/overlayLifecycle.ts`）：

- `tier=desktop|mobile`：强制使用桌面高清模型或移动轻量模型
- `tree=procedural|glb`：切换程序化圣诞树（默认）或原始 GLB 圣诞树
- `foliage=a1|a2|a3`：切换程序化松针样式（默认 `a2`）
- `baroque=hybrid|b1|b2`：切换底座巴洛克柱廊样式（默认 `hybrid`）
- `archBear=blender|original`：切换 Blender 骨骼动画小熊（默认）或静态拱门小熊
- `angle=<度数>` 与 `focus=giant-bear|arch-bear|tree-mid|tree-star`：跳过开场覆盖层并定位到指定角度或特写机位

## 本地开发与复现

需要 Node.js 20 或以上版本。

```bash
npm ci
npm run dev        # 启动本地开发服务器
npm run typecheck  # TypeScript 类型检查
npm test           # 运行全部单元测试
npm run build      # 类型检查并构建静态产物到 dist/
npm run preview    # 本地预览构建产物
```

## 资产说明

仓库内已完整保留线上运行和本地二次构建所需的全部代码、优化后 GLB 模型、MediaPipe 模型文件与背景音乐。开发过程中使用的未压缩原始 Blender 工程与大体积源模型（原本地 `raw-assets/` 目录，约 397 MB）按 `.gitignore` 规则未纳入 Git 版本历史。
