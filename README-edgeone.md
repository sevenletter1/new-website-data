# PriceScope EdgeOne Pages 部署说明

这个版本包含静态页面和 EdgeOne Pages 的 Node Functions，功能和 Vercel 版一样，支持 Target / eBay 实时搜索。

## 项目结构

```
index.html
images/
lib/core.js
demo-products.json
node-functions/
  api/
    health.js
    rate.js
    search.js
```

## 部署步骤

1. 把本文件夹里的内容上传到一个新的 GitHub 仓库（或者上传到已有仓库根目录）。
2. 打开 EdgeOne Pages 控制台：
   <https://console.tencentcloud.com/edgeone/makers>
3. 选择 **导入 Git 仓库**，连接 GitHub，选择这个仓库。
4. 项目设置：
   - Framework / 框架：选择 **Other**（其他）
   - Root Directory：`./`
   - Build Command：留空（不需要构建）
   - Output Directory：留空（静态文件在根目录）
5. 在项目 **Environment Variables** 中添加：

```
EBAY_CLIENT_ID=你的 Client ID
EBAY_CLIENT_SECRET=你的 Client Secret
EBAY_SANDBOX=true
EBAY_MARKETPLACE_ID=EBAY_US
TARGET_API_KEY=9f36aeafbe60771e321a7cc95a78140772ab3e96
TARGET_PRICING_STORE_ID=3991
SEARCH_PROVIDER=auto
```

6. 点击部署，等待完成。
7. 打开项目提供的免费域名，测试：

```
你的域名/api/health
你的域名/api/search?q=headphones&limit=2&provider=ebay
你的域名/?live=headphones
```

## 说明

- EdgeOne Pages 免费版支持 Cloud Functions（Node Functions），所以实时搜索可以像 Vercel 一样工作。
- 免费版额度足够课程项目使用。
- 国内用户需要登录腾讯云账号后才会获得长期有效的默认域名。
- 不要把 `config.json` 上传到 GitHub。
