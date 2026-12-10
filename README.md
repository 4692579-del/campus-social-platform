# 萃 Cui

萃 Cui 是使用微信原生小程序和微信云开发的校园社交应用。访客可浏览公开广场。登录后可发布动态、评论、点赞、收藏和关注。校园圈等认证参与场景由服务端校验学校认证。消息和私信保留占位入口。

四个底部入口共用 `miniprogram/shell/` 的页面壳。访问过的面板保留挂载，独立页面使用微信页面栈。动态支持图片和视频，引用和转发使用各自的发布路径。页面状态与视觉约定见 [AGENTS.md](AGENTS.md)。

## 本地编译与测试

在微信开发者工具打开仓库根目录，按 `project.config.json` 中的基础库版本进行普通编译。主包源码位于 `miniprogram/`。云端能力依赖已有测试环境、集合、索引、权限及云函数配置。

使用 `.nvmrc` 指定的 Node 版本，在仓库根目录执行 `npm ci --ignore-scripts` 和 `npm run check`。测试使用本地夹具。`npm test` 只运行测试，`npm run verify:wechat` 执行微信本地编译及包体积和质量扫描。运行 `node scripts/quality-output.cjs` 查看项目外的本地产物路径。分包对比、模拟器和真机回归见 [工程质量回归规范](docs/工程质量回归规范.md)。

## 云函数源码与回退

- `cloudfunctions/userServiceNode20/` 是现行客户端调用的用户服务，也是本地测试使用的源码目录。它包含入口、触发器声明、邮件图片和视频转码 Worker。任何未来部署都需核对目标环境的运行时、超时、依赖与实际触发器归属。见 [账号安全与邮件部署验收](docs/账号安全与邮件部署验收.md) 和 [动态图片部署与验收](docs/动态图片部署与验收.md)。
- `cloudfunctions/hotboard/` 是独立的热榜函数。见 [全网热搜部署与验收](docs/全网热搜部署与验收.md)。
- 若需为旧函数名准备当前源码的独立本地目录，在干净的 Git 工作树运行 `node scripts/prepare-user-service-rollback.cjs`。默认生成被 Git 忽略的 `cloudfunctions/userService/`，也可传入一个已存在的输出父目录。脚本拒绝覆盖现有目录，生成后应审核实际云函数名、运行时、触发器和环境配置。
- 若需恢复曾部署的旧版本，应使用当时的归档制品或对应提交。整理前的 `33f9429` 可恢复仓库内的 `userService` 与 QuickStart 源码。QuickStart 线上用途及调用方按实际云环境核对。

业务端约束和验收入口见 [动态广场](docs/动态广场部署与验收.md)、[学校认证](docs/学校认证申请部署与验收.md) 和 [管理员工作台](docs/角色权限与管理员工作台.md)。
