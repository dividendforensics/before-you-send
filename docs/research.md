# Research behind the design

Summaries in my own words. Each entry links to the paper or official page.

| Source | Finding | Used for |
|---|---|---|
| Min et al., FActScore (2023) https://arxiv.org/abs/2305.14251 | Long answers are scored more accurately when split into small facts | Splitting an answer into claims |
| Choi et al., Decontextualization (2021) https://arxiv.org/abs/2102.05169 ; Gunjal & Durrett, Molecular Facts (2024) https://arxiv.org/abs/2406.20079 | A split sentence loses what "it" or "the company" refers to, and checks go wrong | The "About" line on each claim |
| Dhuliawala et al., Chain-of-Verification (2023) https://arxiv.org/abs/2309.11495 | Asking a verification question first reduces errors | The "Look for" question |
| Song et al., VeriScore (2024) https://arxiv.org/abs/2406.19276 | Opinions and predictions should be left out of factuality scores | The "can't be checked" list |
| Rashkin et al., Attributable to Identified Sources (2023) https://arxiv.org/abs/2112.12870 ; Li et al., AttributionBench (2024) https://arxiv.org/abs/2402.15089 | Models often misjudge whether a source supports a claim | Quote lock; cautious label for rule-only matches |
| Venktesh et al., QuanTemp (2024) https://arxiv.org/abs/2403.17169 | Numerical claims are the hardest for models | Figures checked by code with unit and scale |
| Tang et al., MiniCheck (2024) https://arxiv.org/abs/2404.10774 ; Amazon Bedrock Guardrails contextual grounding check https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html | A dedicated grounding checker is an efficient second judge | Optional grounding score |
| Manakul et al., SelfCheckGPT (2023) https://arxiv.org/abs/2303.08896 | Disagreement between judges signals risk | "AI and rules disagree" flag |
| Wineburg & McGrew, Lateral Reading (2017); Caulfield, SIFT https://hapgood.us/2019/06/19/sift-the-four-moves/ | Professional fact-checkers first ask who is behind a source | "Who published this source?" |
| Bansal et al. (CHI 2021) https://arxiv.org/abs/2006.14779 ; Vasconcelos et al. (CSCW 2023) https://arxiv.org/abs/2212.06823 | Explanations reduce over-reliance only when checking them is cheap | Highlighted evidence and counter-evidence |
| Buçinca et al. (CSCW 2021) https://arxiv.org/abs/2102.09692 | Making a judgement before seeing the AI's reduces over-reliance | "Make my own call first" |
| Gao et al., RARR (2023) https://arxiv.org/abs/2210.08726 | Minimal edits fix attribution errors while keeping the original | Smallest correction |
| IFCN Code of Principles https://ifcncodeofprinciples.poynter.org | Readers should be able to repeat the check | Receipt with quote, source link and time |
| Tow Center (2025) https://www.cjr.org/tow_center/we-compared-eight-ai-search-engines-theyre-all-bad-at-citing-news.php ; EBU/BBC (2025) https://www.ebu.ch/news/2025/10/ai-s-systemic-distortion-of-news-is-consistent-across-languages-and-territories-international-study-by-public-service-broadcaste ; Ding et al. (2025) https://arxiv.org/abs/2501.01303 | AI answers about the news are often wrong; citations raise trust | Why the app exists |
