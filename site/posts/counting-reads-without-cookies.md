---
title: Counting reads without cookies
description: How the read counter on this site works. It stores a path and a number, and nothing about the person who read it.
date: 2026-12-30
draft: true
---
At the bottom of every page here there is a small number: how often this site has been read. I wanted that number. I did not want to know who you are.

Most counters start from the visitor. They hand you an id, keep it in a cookie, and then need a banner to ask if that was all right. I started from the page instead.

## What gets sent

When the foot of a page comes into view, your browser sends one line to my own small service: the path. For this page that is all of it.

```
POST /v1/hit
{ "path": "/blog/counting-reads-without-cookies" }
```

Back comes the count for that page and the total. No id, no cookie, no list of who came from where.

## What gets kept

Two things: a table of paths with a number next to each, and one total. Redis adds one to both. That is the whole record, so there is nothing in it that could be traced back to you.

## What keeps it honest

- **Only real pages count.** The service reads my sitemap, and a path that is not in it gets a 404. Nobody can fill the table with nonsense.
- **There is a speed limit.** 120 counts a minute from one address, then it says no. The address is used for that check and never written next to a count.
- **No answer, no number.** If the service is down, the line at the bottom stays hidden. A wrong number would be worse than none.

## What I gave up

I can't tell you how many different people came. If you read this page three times, that is three reads. For a site like mine, that is a fair trade.
