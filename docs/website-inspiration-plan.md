# ChoZen website: inspiration shortlist and plan

Status: DRAFT for owner review. Nothing has been built yet.
Seat: Orchestrator. A different seat must review this before any build starts.

## 1. What this plan is grounded in (verified)

Source: the ChoZen design system artifact (`project/README.md`, version 1794762307-6369) and `brand/textures/` in this repo.

- Brand: ChoZen Unlimited. Faith-rooted (1 Peter 2:9), selling modest athleisure, maxi dresses and sets, and digital products.
- Look: new-age futuristic. Black void, machined silver and chrome, blues from navy to electric glow. Calm and precise, never loud.
- Type is already chosen: **Orbitron** for display text and **Exo 2** for body text (both on Google Fonts).
- Tokens: `void`, `surface-raised`, `gunmetal`, `line`, `ink`, `silver`, `blue` (the only action colour), `glow`, `navy`, `chrome-hi`→`chrome-lo`.
- Bans: purple, rainbow or neon-pink gradients, emoji, hype, pill shapes (tags excepted), grey drop shadows.
- Motion textures already have prompts written (`liquid-chrome`, `blue-light-sweep`, `brushed-silver-grain`) for kie.ai Seedance 2.0. Estimated cost is about $3.69 for all three, and no clips have been generated yet.
- Known gaps: the wordmark only exists at 160×107 px, the checkmark has no true vector, and **the live Shopify theme still uses the old green/burgundy palette**.

Consequence: we don't need the guide's font or colour-picking sites. The brand already made those choices. The guide is useful for **layout, sections, details and motion**.

## 2. The shortlist (12 of ~150)

I checked that each link responded on 2026-12-04. Sites marked † blocked the automated check (403/429), so they're unverified but probably fine in a browser.

| # | Resource | Use it for | How to use it for ChoZen |
|---|---|---|---|
| 1 | [Godly](https://godly.design/) | Whole-site direction | Save 3–5 dark, restrained sites. Skip anything purple or neon. |
| 2 | [curated.design](https://curated.design/) | Fashion / e-commerce references | Filter to fashion and apparel. Look at how product grids sit on dark backgrounds. |
| 3 | [Land-book](https://land-book.com/) † | Homepage layouts at volume | Search "dark" plus "fashion". |
| 4 | [Supahero](https://supahero.io/) | Hero section | Pick one hero that leaves room for a motion-texture background and one action. |
| 5 | [Navbar Gallery](https://www.navbar.gallery/) | Store navigation | Minimal nav that works well on mobile and keeps the cart obvious. |
| 6 | [Footer.design](https://www.footer.design/) | Footer | Somewhere to put the scripture line and the brand promise. |
| 7 | [details.so](https://www.details.so/inspo) | Small interactions | Hover states, focus rings in `glow`, add-to-cart feedback. |
| 8 | [Design Spells](https://designspells.com/) † | Details that make it feel premium | Same as above. Pick at most 2–3 so it stays calm. |
| 9 | [Animation Dictionary](https://animation-dictionary.pages.dev/en/) | Plain-CSS motion | These are pure CSS, so they work in a Shopify theme without React. |
| 10 | [Fonts In Use](https://fontsinuse.com/) | Checking the Orbitron decision | See Orbitron on real sites before we commit (see fork B). |
| 11 | [DesignMD](https://designmd.me/) | Extracting a reference site's system | Run it on a site we like and compare spacing and type scale against our tokens. |
| 12 | [Gradient Lab](https://backgrounds.supply/gradient-lab) | Free fallback backgrounds | Use only if we don't run the kie.ai textures. Navy/blue/black only. |

Claude skills from the guide that are worth a look, **but only after review** (see hard stops): [Taste skill](https://github.com/Leonxlnx/taste-skill) and [Impeccable](https://github.com/pbakaus/impeccable). I couldn't read either repo from this session because it's scoped to this repo, so I haven't verified what they contain.

### Rejected, with reasons

- **The guide's font and colour sites** (Fontshare, Coolors, Pinterest palettes): the brand already has fonts and tokens. Using them would reopen settled decisions.
- **Sound sites** (uisfx, Bencho, Cuelume): sound on a calm clothing store breaks the "never loud" rule and annoys shoppers.
- **Paid prompt sites** (MotionSites, Layers, SceneAI, Scrolltide paid): they cost money and repeat what we can prompt ourselves.
- **3D sites** (Three UI, Canvas UI): heavy on mobile, and they hurt store speed and conversion.
- **React animation libraries** (Aceternity, Magic UI, React Bits): they only work if fork A goes to a standalone site. Many of their defaults use the banned blue-purple glow.
- **Logo galleries**: the logo gap is a missing **vector source file**, which inspiration won't fix.

## 3. Genuine forks (the owner decides)

**A. Where does the site live?**
- A1 (recommended): **re-skin the existing Shopify store** with the new tokens. That's where the sales happen, and it's the documented gap. Limit: Liquid plus CSS, so no React component libraries.
- A2: a standalone brand/landing site (for example on Vercel) that links to Shopify for checkout. More motion freedom, but it's a second site to maintain and it splits traffic.
- A3: both. Standalone first, Shopify later. Rejected for now because it doubles the scope.

**B. Keep Orbitron for display text?**
- B1 (recommended): keep it, but only for short headlines and eyebrows, as the system already says. It's decided, and it's free.
- B2: check Fonts In Use first. Orbitron is a very common "futuristic" default and can look generic. If it does, look for a sharper display face on Fontshare, which would need a design-system update.

**C. Backgrounds**
- C1 (recommended): generate the three kie.ai textures (about $3.69, needs your go-ahead) and use one per page at most.
- C2: free gradients from Gradient Lab, with no spend.

## 4. Plan (assuming A1 / B1 / C1)

1. **Collect references (you, ~30 min):** take 5–8 screenshots from resources 1–8. Write one line on each, like "the spacing on this hero". Upload them here.
2. **Synthesise (Orchestrator):** map each reference to our tokens and produce a one-page homepage wireframe spec: hero, featured collection, scripture or brand-promise band, product grid, footer.
3. **Review (a different seat):** the pressure-tester checks the spec against the design-system bans and contrast rules.
4. **Build:** generate one test texture, then the rest. Then make a Shopify theme draft on a **duplicate, unpublished theme**.
5. **Done:** you check the duplicate theme on your phone and on desktop and approve it before anything is published.

## 5. Hard stops

- No change to the **live** Shopify theme. Work happens on a duplicate, and you publish it.
- No kie.ai spend until you confirm (it also needs `KIE_API_KEY` set in the environment).
- No third-party Claude skill gets installed until someone has read its contents.
- No hero use of the wordmark until a vector or a 2000 px+ source exists.
- Nothing ships that uses purple or neon gradients or breaks the 4.5:1 text contrast rule.

## 6. Verified / inferred / unknown

- Verified: brand rules and tokens (design-system README), the texture prompts and cost (repo), and that sites 1–2, 4–7 and 9–12 respond.
- Inferred: that you want Shopify to be the main surface. It's the only live storefront mentioned in the sources.
- Unknown: the Shopify store URL and theme name, whether `KIE_API_KEY` is set, and the contents of Taste skill and Impeccable.
