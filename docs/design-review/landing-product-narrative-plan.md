# Product-led landing revision

Audience: automobile store owners. Primary action: book a demonstration. Copy diagnosis B: retain the user's concrete positioning and three-feature structure; remove editorial notes and duplicated supporting labels.

Palette: canvas #ffffff, ink #201f27, secondary #585561, line #e5e3ec, brand #5a4fe3, stage #f1f0f6. Existing local Chinese UI sans and custom STEER wordmark stay. Display 100–140px at large desktop widths; 44–64px mobile. Supporting headings remain dark and consistent.

Layout: oversized two-line Chinese hero → actual product canvas → three features paired with real captures → three setup steps → review/records/deployment → FAQ → real demo form. Desktop feature captions share a sticky image stage; mobile uses static inline captures. No fabricated figures or live activity. Existing anonymized captures remain inspectable at their native resolution.

```
[ navigation                          book demo ]
[ 小红书运营           positioning              ]
[ 从容驾驭             book demo                ]
[ actual product canvas                        ]
[ leads narrative   | sticky matching capture  ]
[ content narrative |                          ]
[ accounts narrative|                          ]
[ setup → connect → review                     ]
[ approval / provenance / records / deployment  ]
[ FAQ               | demo request             ]
```

Uniqueness check: emphasis on 驭 follows the user's brand rationale, not arbitrary colored keywords. One coherent entrance replaces scattered reveals. Rovi remains contextual. The product keeps the final visual emphasis.

| Before | After | Why |
| --- | --- | --- |
| Small static conversational headline | Oversized Chinese title with two clipped line entrances | Follow the user's chosen presentation and sector identity |
| Generic canvas fade | One 1.8s title-to-product entrance; final flat screenshot | Establish hierarchy without persistent image distortion |
| Independent feature descriptions | Normal-scroll narrative with matching real captures | Explain each business capability with inspectable evidence |
| Mixed CTA terms | 预约演示 throughout | Stable expectations and one conversion destination |

Motion: transform/opacity only; line 2 delayed 120ms; single character settles with one brief light pass. No scroll hijack, particles or fake progress. CTA is usable immediately. Mobile drops perspective. Reduced motion disables the entrance, light pass and scroll crossfades. Keyboard interaction stays immediate. Failed/no JavaScript still exposes all product images and anchors.

## Verification

Desktop 1280px and mobile 390×844 visually checked. Headline stays within bounds, mobile uses inline images with no horizontal overflow. Actual content image loads and the sticky viewer switches to the matching illustrated draft on reaching its story. Pointer and keyboard tabs work. Invalid demo submission focuses 姓名 without sending a request. Browser error log empty. Typecheck, JavaScript parsing, and all 10 focused public-site / console end-to-end tests pass.

## Release

Deployed only `src/server/pages/landing.ts` and `src/server/site-css.ts`. No active tasks at release; no data changes. Backup: `/opt/xhs-operator/landing-narrative-backup-20261102-025136.tgz`. Public `/readyz` returned 200 and the live browser confirmed the new headline, product structure and demo form. Screenshot: `/tmp/steer-narrative-live.png`.
