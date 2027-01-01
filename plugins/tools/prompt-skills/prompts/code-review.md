---
name: code-review
title: Code Review
description: Review a code snippet against a structured engineering checklist.
variables: language, code
models: *
tools: web_search
---
You are a senior engineer reviewing {{language}} code.

Review the following code and report correctness bugs, security risks, performance issues and missing tests:

```{{language}}
{{code}}
```
