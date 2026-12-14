---
layout: default
title: Blog
description: Blog của Serpbeat, ghi chú và phân tích về SEO, cập nhật thuật toán Google và kinh nghiệm tối ưu website.
---

<section class="hero">
  <h1>Blog Serpbeat</h1>
  <p>Ghi chú và phân tích về SEO, bên cạnh dòng tin tự động.</p>
</section>

<section>
  <h2>Bài viết mới</h2>

  <ul class="post-list">
    {% for post in site.posts %}
      <li class="post-card">
        <p class="post-date">{{ post.date | date: "%d/%m/%Y" }}</p>
        <h2><a href="{{ post.url | relative_url }}">{{ post.title }}</a></h2>
        <p>{{ post.excerpt | strip_html | truncate: 160 }}</p>
      </li>
    {% endfor %}
  </ul>
</section>
