# 生态与进化系列讲座申报及信息发布助手

网站提供讲座申报说明、审批表读取、海报生成和审核邮件入口。[正式网站](https://mayinsitan1.github.io/ees-seminar-poster/)

## 本地预览

克隆仓库后，在项目目录用 Python 启动本地网页服务。

```sh
git clone https://github.com/mayinsitan1/ees-seminar-poster.git
cd ees-seminar-poster
python3 -m http.server 8000 --bind 127.0.0.1
```

在浏览器打开 [本地预览地址](http://127.0.0.1:8000/)。

## 常改文件

| 要修改的内容 | 文件 |
| --- | --- |
| 申报说明、首页文案、流程步骤、审核收件人 | `index.html` |
| 页面样式与手机端布局 | `style.css` |
| 表单联动、审核邮件主题和正文、PDF 下载 | `app.js` |
| USC 审批表识别、信息提取与核对 | `approval.js` |
| 海报和三页 PDF 的排版 | `poster.js` |
| 字体、标识和 Alpha／Beta 空白模板 | `assets/` |
| 公众号讲次同步和建议值 | `scripts/sync-lecture-number.py`、`assets/lecture-number.json` |

## 协作与发布

仓库所有者可在 GitHub 的 **Settings → Collaborators → Add people** 邀请维护者。维护者接受邀请后，可以在自己的电脑上打开克隆的项目目录，用 Codex 或其他 AI 编程工具修改代码，并用自己的 GitHub 账号提交更改。[GitHub 协作邀请说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/repository-access-and-collaboration/inviting-collaborators-to-a-personal-repository)

建议在分支上修改及本地预览，再发起 Pull Request。可以直接给 AI 编程工具这样的任务。

> 请先阅读 README，在新分支修改申报说明。用本地网页检查手机和电脑布局，再提交 Pull Request 供我确认。

GitHub Pages 从 `main` 分支的根目录发布。合并后可在 Actions 查看部署状态，再打开正式网址核对效果。测试审批表读取和 PDF 下载时，请使用脱敏样本。

GitHub Actions 每天两次检查学院公众号合集和中大新闻网收录的讲座预告。表单在讲次为空时建议填写最近查到的讲次加一。遇到新预告时，也可以在 Actions 手动运行 **Refresh suggested lecture number**。
