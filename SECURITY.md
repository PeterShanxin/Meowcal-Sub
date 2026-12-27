# Security policy

## Reporting a vulnerability

Do **not** open a public issue for a security vulnerability.

Report privately through GitHub's private vulnerability reporting:

<https://github.com/PeterShanxin/Meowcal-Sub/security/advisories/new>

If that form is unavailable, email the maintainer at shanxin@u.nus.edu.

Include:

- a description of the issue;
- steps to reproduce;
- affected versions if you know them.

Do not include captured subtitle text, screenshots of what you were watching,
or raw logs that contain them. This application reads text off the screen.
Timings, error codes, engine state, and file paths are the parts that help.

There is no bug bounty.

## What this project treats as sensitive

- updater signing keys and GitHub tokens;
- captured or translated subtitle text;
- model and runtime download hashes and URLs, which are supply-chain data.

## Support impersonation and scams / 假冒技术支持与诈骗

Issue comments and private messages can impersonate maintainers. Do not run
scripts or commands from unverified support links, install unofficial repair
tools, disable security protections, or share passwords, API keys, access
tokens, or unredacted diagnostics. Verify support instructions in the official
repository before acting. Get application downloads from the official website,
this repository's Releases, or its Microsoft Store listing, where available.
Normal bug reports and feature requests are welcome in Issues. If you see a
suspicious comment, use its GitHub **Report content** menu when available, or
[contact GitHub Support](https://support.github.com/contact). If you already ran
an unknown script, stop using the affected device for sensitive activity and
seek security assistance.

Issue 评论和私信可能假冒维护者。不要执行未经核实的技术支持链接中的脚本或命令、
安装非官方修复工具、关闭安全防护，或提供密码、API Key、访问令牌和未脱敏诊断信息。
操作前请通过官方仓库核实支持说明。应用请从官网、本仓库 Releases 或可用的微软商店
页面获取。普通故障和功能建议仍欢迎通过 Issue 反馈。如遇可疑评论，请使用该评论的
GitHub **Report content（举报内容）** 菜单（如可用），或联系
[GitHub Support](https://support.github.com/contact)。如果已经执行未知脚本，
请停止在受影响设备上进行敏感操作，并寻求安全协助。

## Supported versions

Security fixes target the current release on
[GitHub Releases](https://github.com/PeterShanxin/Meowcal-Sub/releases) and
the `main` branch. Older packaged versions are not separately maintained.
