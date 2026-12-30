# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\ui-audit.spec.ts >> setup saves a changed pair onto the latest stored settings only
- Location: frontend-tests\browser\ui-audit.spec.ts:28:1

# Error details

```
Test timeout of 30000ms exceeded.
```

# Page snapshot

```yaml
- generic [ref=e3]:
  - generic [ref=e5]:
    - generic [ref=e6]: Meowcal Sub Setup
    - generic [ref=e12]:
      - generic "Capture, translation, and native windows require the Windows app.": Browser preview
  - generic [ref=e13]:
    - heading "Choose your languages" [active] [level=1] [ref=e14]
    - paragraph [ref=e15]: Meowcal Sub reads subtitles in the first language and translates them into the second. You can change them later on Home.
    - generic [ref=e18]:
      - button "Original subtitles zh-CN" [disabled] [ref=e20]:
        - generic [ref=e21]: Original subtitles
        - generic [ref=e22]: zh-CN
      - button "Swap languages" [disabled] [ref=e25]
      - button "Translate into en-US" [disabled] [ref=e29]:
        - generic [ref=e30]: Translate into
        - generic [ref=e31]: en-US
  - contentinfo "Step 2 of 5" [ref=e34]:
    - button "Back" [ref=e35] [cursor=pointer]
    - button "Continue" [ref=e45] [cursor=pointer]
```