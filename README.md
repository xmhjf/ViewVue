# ViewVue Studio

纯前端 Web 端 **Hexagon / Intergraph SmartPlant 3D / SmartPlant Review (`.vue` + `.xml`)** 工业级三维模型解析与审查工作台。无需后端格式转换、无需安装桌面插件，所有解析均在浏览器本地完成（零上传泄密风险），直接将本地 `.vue` 与配套 `.xml` 拖入页面即可极速浏览、审查与批注。

- **在线体验**：GitHub Pages（推送 `main` 分支后自动部署）
- **源码仓库**：[xmhjf/ViewVue](https://github.com/xmhjf/ViewVue)

## 核心特性

### 1. 纯前端 `.vue` 二进制解析与完备几何引擎 (`src/parser/vueParser.js`)
- 直接解析 `SmartPlant Review` 文件头、专业分组链表（`Disciplines`）、材质表（Ambient / Diffuse / Specular / Opacity）与 SmartPlant 3D UID 映射。
- 完整支持 SmartPlant 3D 常见实体、曲面与曲线图元，内置平滑顶点法线与实体封口：
  - `231` / `230`：多级组合体与带 4×4 局部变换矩阵的图元组
  - `14`：平面裁剪面（支持多边界环**内孔扣减**，如开孔平台板、带孔法兰面）
  - `31`：拉伸曲面 / 封口实体（圆、多段线、复合曲线 `12` 沿向量拉伸，自动生成端面封口）
  - `32`：旋转曲面（弯头、封头、法兰等绕轴旋转及端面封口）
  - `33`：直纹放样曲面（双截面放样，如电缆桥架与变径段）
  - `24` / `27`：B-Spline / NURBS 自由曲面与曲线（如螺旋楼梯、弧形栏杆、扫掠管件）
  - `23` / `29` / `30`：圆锥/圆台、球面、圆环面（平滑法线）
  - `4` / `15` / `16` / `3` / `40`：独立多边形、圆盘、圆弧、轴网线段与点标记
- **模型完整性自动体检**：解析阶段自动统计未支持图元/曲线、静默丢弃图元、空几何对象与包围盒偏差，支持一键定位异常构件并导出 JSON 诊断报告。

### 2. 设计端 SP3D 工厂目录树复原 (`src/parser/xmlParser.js`, `src/utils/sp3dIcons.js`)
- 自动剥离 `AAAV:M:` 等模型前缀，实现 `.vue` 几何与 `.xml` 业务属性的 100% UID 精准关联。
- 按 SmartPlant 3D 真实关系方向重建与设计端 **Workspace Explorer** 一致的系统层级（`Plant -> Area -> Unit -> Electrical / Equipment / HVAC / Process / Structural / Supports`），配套完整 SP3D 矢量 SVG 图标集：
  - 子→父关系：`PBSSystemHierarchy`、`PipingConnectors`、`SPSMemberSystemSysParent`、`MemberDesignParent`、`EquipmentNozzle`、`EquipmentComponents`、`EquipmentComponentComponents`、`EquipmentFoundationPortComposition`、`SupportHasComponents` 等。
  - 父→子关系：`OwnsPartOcc`、`OwnsImpliedParts`、`OwnsImpliedItems`。
  - 兜底归属：支持基于 `I3DSystemHierarchy.SP3D_SystemPath` 挂接防火层（`P3DFireProofing`）及基于 `I3DRange` 包围盒归属基础组件/节点板（`P3DFootingComponent`、`P3DCustomPlatePart`），并自动还原顶层 `Plant / Area / Unit` 虚拟节点。
- 支持勾选目录树任意分支**按子树整体显隐**、点击系统/设备/管线高亮子树，以及三维点选时自动展开并滚动定位。

### 3. 超大模型高性能架构 (`src/workers/parseWorker.js`, `src/viewer/sceneManager.js`, `src/utils/modelCache.js`)
- **后台 Web Worker 流式压缩合批**：主线程仅传递轻量 `File` 句柄，Worker 内读取 `.vue` 并按「专业 × 材质」直接输出连续缓冲，解析后立即释放原始字节流，通过 `Transferables` 零拷贝回传，彻底消除 CPU 双份几何拷贝。
- **Int8 归一化法线压缩**：顶点法线从 `Float32Array`（12 B/点）压缩为 `Int8Array`（3 B/点），法线内存与 GPU 显存直降 75%，视觉无损。
- **自适应细分 LOD**：按文件体积（>40 MB / >120 MB）与对象规模自动分级调整曲面圆周段数。
- **两级 AABB 拾取**：中小型模型启用 `three-mesh-bvh` 加速射线检测；超大型模型（>150 万三角面）自动切换为零 BVH 额外内存的「构件 AABB 粗筛 + 切片 Möller–Trumbore 精确求交」，避免内存峰值与卡顿。
- **IndexedDB 本地秒开缓存**：64 MB 以下模型自动缓存合批结果实现再次打开秒开；超过 64 MB 自动跳过整包序列化防止浏览器 OOM。

### 4. Navisworks 级三维审查工具集 (`src/tools/`)
- **六面交互式剖切盒 (`sectionManager.js`)**：支持三维视图直接拖拽 X/Y/Z 箭头手柄推拉 6 个剖切面与滑块微调。
- **精确测量 (`measureManager.js`)**：点到点三维测距（显示直线距离 D 与 ΔX/ΔY/ΔZ）及 SmartPlant 真实米制坐标（E / N / EL）拾取。
- **跨专业碰撞检查 (`clashDetector.js`)**：支持硬碰撞（Hard Clash）与净距检查（Clearance），红/绿双色高亮 + 周边淡化聚焦，支持导出 CSV 碰撞报告。
- **视点与 3D 审查图钉 (`viewpointManager.js`)**：保存相机视点/剖切状态与缩略图、在模型表面放置带状态流转（待处理 / 已确认 / 已解决）的 3D 图钉，支持 JSON 导入/导出。
- **跨属性组合查询与选择集**：按专业、名称、SP3D 类型、材料描述组合筛选，支持高亮、孤立与保存为选择集。

### 5. ViewVue Studio 现代工业界面 (`index.html`, `styles.css`, `src/viewer/viewCube.js`)
- **全屏沉浸式三维画布** + **可折叠毛玻璃悬浮侧栏** + **底部居中 CAD 工具坞（Dock）**。
- **右上角交互式 3D ViewCube** 导航立方体与快捷标准视图（ISO / 顶 / 前 / 右）。
- **暗夜工业 / 浅色工程双主题**一键切换，联动同步 Three.js 三维画布背景。
- 支持环绕（Orbit）/ 第一人称漫游（Walk：WASD + Q/E + Shift）、透视/正交切换、实体/线框/X-Ray、一键专业着色、高清 PNG 截图及快捷键（`F` 全图 / `I` 孤立 / `H` 隐藏 / `Esc` 取消）。

## 快速运行

本项目基于原生 ES Modules 与 CDN Import Map，**无需打包构建**，任意静态 HTTP 服务器即可启动：

```bash
# 方式 1：使用 npm 脚本（端口 5173）
npm run dev

# 方式 2：使用 Python 内置静态服务器
python3 -m http.server 8080
```

在浏览器中打开对应地址（如 `http://localhost:5173`），将 `.vue` 与配套 `.xml` 文件一起拖入页面即可开始浏览。

## 命令行解析验证

可使用内置 Node.js 测试脚本校验本地 `.vue` / `.xml` 的解析完整性与 UID 匹配率：

```bash
node test/verifyParser.mjs path/to/model.vue path/to/model.xml
```

## 目录结构

```text
ViewVue/
├── index.html                      # ViewVue Studio 主页面（全屏画布 + 悬浮面板 + 底部 Dock）
├── styles.css                      # 暗夜工业 / 浅色工程双主题毛玻璃样式系统
├── package.json                    # ES 模块配置与本地运行脚本
├── src/
│   ├── app.js                      # 应用状态管理、文件加载、目录树渲染、审查工作台与快捷键
│   ├── parser/
│   │   ├── vueParser.js            # SmartPlant .vue 二进制解析、三角化、压缩合批与自检引擎
│   │   └── xmlParser.js            # SmartPlant .xml 设计端工厂层级树与属性解析器
│   ├── workers/
│   │   └── parseWorker.js          # 后台 Web Worker（File 直读 + 压缩合批 + 零拷贝传输）
│   ├── viewer/
│   │   ├── sceneManager.js         # Three.js 合批渲染、两级 AABB/BVH 拾取、显隐与相机控制
│   │   └── viewCube.js             # 右上角交互式 3D ViewCube 导航立方体
│   ├── tools/
│   │   ├── sectionManager.js       # 6 面剖切盒与三维拖拽手柄
│   │   ├── measureManager.js       # 点到点测距与 SmartPlant 真实坐标拾取
│   │   ├── clashDetector.js        # 跨专业硬碰撞/净距检查与 CSV 导出
│   │   └── viewpointManager.js     # 视点保存、3D 审查图钉与 JSON 导入/导出
│   └── utils/
│       ├── modelCache.js           # IndexedDB 本地缓存（带大文件 OOM 防护）
│       └── sp3dIcons.js            # SmartPlant 3D Workspace Explorer 目录树矢量图标集
└── test/
    └── verifyParser.mjs            # Node.js 自动化解析与完整性验证脚本
```
