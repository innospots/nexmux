---
name: summarize
title: Summarize Text
description: Summarize long text into key points with configurable length.
variables: text, maxPoints
tools: *
---
Summarize the following text into at most {{maxPoints}} concise bullet points. Keep facts, numbers and decisions intact.

{{text}}
