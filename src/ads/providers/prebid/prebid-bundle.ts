/**
 * Prebid core plus the modules every site needs, as one lazily loaded chunk.
 * Only import this dynamically (see load-prebid.ts): evaluating it installs
 * window.pbjs, and nothing ad-related may load before the consent decision.
 */
import pbjs from "prebid.js";
import "prebid.js/modules/appnexusBidAdapter";
import "prebid.js/modules/consentManagementTcf";
import "prebid.js/modules/gptPreAuction";
import "prebid.js/modules/priceFloors";
import "prebid.js/modules/tcfControl";

export { pbjs };
