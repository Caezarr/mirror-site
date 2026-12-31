# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed
- 404 robots is `noindex, follow` so crawlers still follow links to real pages; `theme-color` and the web manifest now match the CSS paper colors (`#f5f2eb` / `#161713`)
- Header/footer nav links, brand, and text links now have 48px min-height tap targets; primary nav `aria-label` is "Primary" so screen readers do not announce "navigation" twice
- Homepage meta/OG/Twitter/JSON-LD description shortened to 147 characters so search snippets are not truncated
- Privacy and support `<title>` (and matching OG/Twitter/JSON-LD names) now describe the page using on-page wording, still under 60 characters
- SEO check now requires unique titles ≤60 characters, unique descriptions 70–160 characters, and WebPage JSON-LD name/description to match

### Removed
- SoftwareApplication JSON-LD no longer includes an incomplete Offer (pricing is not decided)

### Added
- Organization `privacyPolicy` and SoftwareApplication `softwareHelp` point at the real privacy and support pages (no Offer or price)
- Privacy and support WebPage nodes now have `@id`, `publisher`, and a `breadcrumb` `@id` matching their BreadcrumbList
- Link checker now resolves JSON-LD `contentUrl`, breadcrumb `item`, `privacyPolicy`, and `softwareHelp`
- 512×512 PNG favicon, `apple-touch-icon`, and web manifest icon (`logo.png`) so Google Search can pick a raster icon larger than 48×48
- Organization `logo` is a 512×512 `ImageObject` (`logo.png`) instead of the 1200×630 OG banner, matching Google's 112×112 minimum
- Homepage JSON-LD now includes a WebPage (`mainEntity` the app) and an ImageObject for `og.png` with width, height, and caption
- Link checker now resolves every local `https://caezarr.github.io/mirror-site/...` URL in `llms.txt`
- Link checker now resolves every sitemap.xml `<loc>` and JSON-LD `url`/`logo`/`image` to a file in the repo
- `site.webmanifest` `scope` is `/mirror-site/` so start URL and scope match the GitHub Pages prefix
- SoftwareApplication `featureList` from the homepage principles; privacy/support WebPage `about` the app; privacy `datePublished` from the effective date
- `twitter:creator` on privacy and support; SEO check requires title/description to match OG and Twitter cards
- Privacy policy title is a document heading, not a complementary landmark; effective date is a `<time datetime>`
- SEO check and html-validate now require a single h1 and sequential heading ranks
- SEO check now requires `robots.txt` to advertise `sitemap.xml` and not Disallow indexable URLs
- `og:locale` on every page; SEO check requires `html lang="en"` and `og:locale=en_US`
- 404 page now has the same skip link, header, and footer as other pages (absolute `/mirror-site/` paths)
- `og:image:width` / `og:image:height` (1200×630) and `og:image:type` on every public page; SEO check requires absolute https OG/Twitter image URLs
- `validate-seo.js` now cross-checks canonical, `og:url`, title, description and sitemap entries for every indexable page
- `WebSite` JSON-LD node on the home page; privacy and support pages reference it by `@id`
- Root `CODEOWNERS` for review routing to `@Caezarr`

### Changed
- 2026-12-24: sitemap `lastmod` refreshed
- Link checker treats `MAILTO:`/`TEL:`/`DATA:` case-insensitively and protocol-relative `//…` URLs as external; `site.webmanifest` `start_url` is `/mirror-site/`
- Meta, Open Graph, and Twitter descriptions now reuse each page's own intro copy
- 2026-12-06: sitemap `lastmod` refreshed (pages changed on 2026-11-18 and 2026-12-06)
- 2026-10-09: SEO hygiene pass — refreshed `llms.txt` product positioning, updated sitemap lastmod dates
