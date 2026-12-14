# Third-party notices

## WBGT, Version 1.1 (Argonne National Laboratory)

`src/lib/liljegren.ts` is a TypeScript translation of the C program "WBGT, Version 1.1" by James C. Liljegren, which implements Liljegren, Carhart, Lawday, Tschopp and Sharp (2008), "Modeling the Wet Bulb Globe Temperature Using Standard Meteorological Measurements", Journal of Occupational and Environmental Hygiene 5(10): 645-655. The changes made in the translation are listed at the top of that file. The solar position routine in the same program is by Nels Larson, Pacific Northwest National Laboratory.

This product includes software produced by UChicago Argonne, LLC under Contract No. DE-AC02-06CH11357 with the Department of Energy.

```
               Copyright (c) 2008, UChicago Argonne, LLC
                       All Rights Reserved

                        WBGT, Version 1.1

                        James C. Liljegren
              Decision & Information Sciences Division

                        OPEN SOURCE LICENSE

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.  Software changes,
   modifications, or derivative works, should be noted with comments and
   the author and organization's name.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the names of UChicago Argonne, LLC or the Department of Energy
   nor the names of its contributors may be used to endorse or promote products
   derived from this software without specific prior written permission.

4. The software and the end-user documentation included with the
   redistribution, if any, must include the following acknowledgment:

   "This product includes software produced by UChicago Argonne, LLC
   under Contract No. DE-AC02-06CH11357 with the Department of Energy."

DISCLAIMER

THE SOFTWARE IS SUPPLIED "AS IS" WITHOUT WARRANTY OF ANY KIND.

NEITHER THE UNITED STATES GOVERNMENT, NOR THE UNITED STATES DEPARTMENT OF ENERGY,
NOR UCHICAGO ARGONNE, LLC, NOR ANY OF THEIR EMPLOYEES, MAKES ANY WARRANTY, EXPRESS
OR IMPLIED, OR ASSUMES ANY LEGAL LIABILITY OR RESPONSIBILITY FOR THE ACCURACY,
COMPLETENESS, OR USEFULNESS OF ANY INFORMATION, DATA, APPARATUS, PRODUCT, OR
PROCESS DISCLOSED, OR REPRESENTS THAT ITS USE WOULD NOT INFRINGE PRIVATELY OWNED RIGHTS.
```

## Weather data

Forecast, historical weather and place search by [Open-Meteo](https://open-meteo.com/), licensed CC BY 4.0. The four replay days in `src/data/replay/` come from its historical weather API.

## Reference values used in tests

`tests/unit/fixtures/osha-wbgt-reference.csv` holds numbers computed, for inputs chosen by this project, with the code that the US OSHA Outdoor WBGT Calculator (https://www.osha.gov/heat-exposure/wbgt-calculator) runs in the browser. That page credits the code as "Original WBGT software Copyright © 2008, UChicago Argonne, LLC, WBGT, Version 1.1, James C. Liljegren", the program whose licence is reproduced above. Only the computed numbers are included here, not the code.
