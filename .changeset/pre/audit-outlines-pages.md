---
'pixi-marrow': patch
---

The reader of an outlines file refuses a polygon without area, which would cut a whole region away. It also reads the page sizes that `pixi-marrow outlines` now writes, and refuses a file whose page sizes are not the sizes of the atlas. An attached container of a skeleton at rest now shows when the code that draws it arrives, without another update.
