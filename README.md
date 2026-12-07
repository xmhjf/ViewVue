# ViewVue

纯前端 Web 端 **Hexagon / Intergraph SmartPlant 3D / SmartPlant Review (`.vue` + `.xml`)** 三维模型解析与浏览工具。无需后端转换、无需安装桌面插件，拖入本地 `.vue` 与配套 `.xml` 文件即可在浏览器中直接解析二进制几何、渲染三维场景并检视工厂层级与工程属性。

## 核心特性

- **纯前端 `.vue` 二进制解析与三角化引擎 (`src/parser/vueParser.js`)**
  - 直接解析 `SmartPlant Review` 文件头、专业分组链表 (`Disciplines`)、材质表 (Ambient / Diffuse / Specular / Opacity) 与 SmartPlant 3D UID 映射。
  - 支持常见 SmartPlant 3D 几何体与曲面图元：
    - `231` / `230`：多级组合体与带 4×4 局部变换矩阵的图元组
    - `14`：平面裁剪面（外轮廓线/多段线/圆/圆弧的自动拼接与耳切法三角化）
    - `31`：拉伸曲面（圆、多段线、复合曲线 `12` 沿向量拉伸）
    - `32`：旋转曲面（圆、圆弧、多段线、复合曲线绕轴旋转，如弯头/法兰）
    - `33`：直纹放样曲面（双截面曲线放样，如电缆桥架）
    - `23`：圆锥 / 圆台曲面
    - `30`：圆环面
    - `4` / `15` / `3` / `40`：独立多边形、圆盘、线段（如轴网）与点标记
- **配套 `.xml` 工厂层级与工程属性解析 (`src/parser/xmlParser.js`)**
  - 自动剥离 `AAAV:M:` 等模型前缀，实现 `.vue` 构件与 `.xml` 业务对象的 UID 关联。
  - 解析 `PBSSystemHierarchy`、`OwnsPartOcc`、`MemberDesignParent` 等关系构建工厂结构树，并展示所有接口属性（材料规格、部件编号、包围盒、创建时间等）。
- **Three.js 交互式三维浏览器 (`src/viewer/sceneManager.js`)**
  - SmartPlant Z-up 到 WebGL Y-up 坐标自动转换与居中对齐。
  - 支持左键旋转 / 右键平移 / 滚轮缩放、标准视图切换（等轴测 / 顶视 / 前视 / 右视）、实体着色 / 线框 / 半透明 X-Ray 切换。
  - 支持点击拾取高亮、按专业分组开关显隐、孤立选中、隐藏选中、关键词搜索定位。

## 快速运行

本项目使用原生 ES Modules 与 Three.js CDN Import Map，**无需构建步骤**，使用任意静态 HTTP 服务器即可运行：

```bash
# 方式 1：使用 npm 脚本（端口 5173）
npm run dev

# 方式 2：使用 Python 内置静态服务器
python3 -m http.server 8080
```

在浏览器中打开对应地址（如 `http://localhost:5173`），将 `.vue` 和配套 `.xml` 文件一起拖入页面即可浏览。

## 命令行解析验证

可使用内置的 Node.js 测试脚本验证本地 `.vue` / `.xml` 文件的解析结果：

```bash
node test/verifyParser.mjs path/to/model.vue path/to/model.xml
```

## 目录结构

```text
ViewVue/
├── index.html                  # 主页面与 UI 布局
├── styles.css                  # 暗色 CAD 风格样式
├── package.json                # ES 模块配置与脚本
├── src/
│   ├── app.js                  # 前端状态管理、拖拽加载、层级树与属性面板
│   ├── parser/
│   │   ├── vueParser.js        # SmartPlant .vue 二进制解析与三角化引擎
│   │   └── xmlParser.js        # SmartPlant .xml 层级与属性解析器
│   └── viewer/
│       └── sceneManager.js     # Three.js 三维场景渲染与交互控制
└── test/
    └── verifyParser.mjs        # Node.js 自动化解析验证脚本
```
