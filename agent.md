# 《学习题库》项目协作规范（agent.md）

本文件给以后接手这个项目的 AI 助手和开发者看，照着做就不会把数据弄乱、不会把隐私传出去。

## 一、三条红线（任何时候都不能破）

1. **`data/` 目录绝不入库、绝不外发。** 里面有 41 个真实账号、密码哈希、做题记录、内部题库和备份。`.gitignore` 已经把它排除，任何情况下都不要 `git add -f data/`，也不要把它打包发到任何地方。
2. **优先原地修改，不推倒重建。** 改页面样式、布局、按钮时不要动数据；页面和数据分开，数据独立存在 `data/app.db`。
3. **删除、重置、清空、覆盖线上内容等不可逆操作，先警告并等用户明确确认。** 用户最怕返工清零，动手前先说清楚会不会丢数据、能不能恢复、是否原地修改。

## 二、分支与合并流程（新功能必须走这套）

**核心原则：`main` 主分支只放验证过的稳定代码，任何新功能、新改动都先在新分支上做。**

1. 从最新主分支开新分支：
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feature/功能名
   ```
   分支命名：`feature/功能名`（新功能）、`fix/问题名`（修 bug）、`docs/文档名`（改文档）。
2. 只在新分支上改代码、提交；**不要在 `main` 上直接开发或提交**。
3. 开发完成后先自测，确认没问题再合并：
   - 本机启动服务：`cd server && node server.js`，打开 `http://localhost:8788` 实际点一遍新功能；
   - 运行 `git status`，确认暂存/提交里**没有 `data/`、没有令牌、没有 `.workbuddy/`**；
   - 有接口改动时，同步检查前端 `public/js/app.js` 和测试脚本 `server/test_api.js`。
4. 测试通过后合并回主分支并推送：
   ```bash
   git checkout main
   git merge feature/功能名
   git push origin main
   ```
5. 合并完成、确认线上无误后，可删掉已合并的分支：`git branch -d feature/功能名`。
6. **未经用户明确同意，不要擅自部署或更新 WorkBuddy 线上站点。** 发布涉及账号数据，必须单独确认方案。

## 三、项目速览

- **类型**：护理刷题与模拟考试平台，《学习题库》v2.1，Node 22+，零第三方依赖。
- **启动**：双击 `启动学习题库.bat`，或 `cd server && node server.js`，访问 `http://localhost:8788`。
- **后端**：`server/server.js`（HTTP 服务 + JSON 接口），`server/db.js`（SQLite 建表），`server/auth.js`（密码哈希与登录会话），另有账号导入、题库构建、接口测试脚本。
- **前端**：`public/index.html`、`public/css/app.css`、`public/js/app.js`（含云配置 `cloud-config.js` 与云功能 `cloud.js`）。
- **数据**：`data/bank.json` 题库只读（5671 题，可作答 5587 题，第四季度范围 1001 题）；`data/app.db` 存账号与全部学习数据；`data/备份/` 存历史备份。
- **GitHub 仓库**：https://github.com/qitengzhang0904/xuexi-tiku

## 四、代码与提交习惯

- 提交信息用简短中文写清楚改了什么，例如「修复错题集导出 CSV 乱码」「新增章节筛选」。
- 每次提交前看一眼 `git status` 和 `git diff`，确保只带了该改的文件。
- 后端改接口时保持中文错误提示风格，注意登录权限（普通用户 / 管理员 / 超级管理员）边界。
- 不修改题库原文、不动 `使用说明.txt` 里的账号与隐私约定。
- 备注、错因、纠错里禁止出现真实患者姓名、住院号等个人信息，只用题目里的代号。

## 五、备份与云端备忘

- 备份整站：先停掉服务（关掉黑色窗口），再复制 `data/app.db`；不要在运行中直接覆盖数据库文件。
- WorkBuddy 云服务曾开通：应用「学习题库」`wbapp_Cpkz1nqUootPDNheCz1H1X`，云端有 AI 解析缓存和用户云备份两张表（均开启仅本人可见）。
- 预留域名 `https://nursing-quiz-bank-94356.app.workbuddy.host` 当前返回 403「链接不完整」，**网站目前不算在线发布**；本机 `http://localhost:8788` 正常使用。
