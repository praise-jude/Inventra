import "server-only";
import type { ServiceModule } from "@/lib/api-platform/types";
import { accountingService } from "@/lib/api-platform/services/accounting";
import { aiService } from "@/lib/api-platform/services/ai";
import { analyticsService } from "@/lib/api-platform/services/analytics";
import { barcodeService } from "@/lib/api-platform/services/barcode";
import { billsService } from "@/lib/api-platform/services/bills";
import { chatbotService } from "@/lib/api-platform/services/chatbot";
import { crmService } from "@/lib/api-platform/services/crm";
import { documentsService } from "@/lib/api-platform/services/documents";
import { forecastingService } from "@/lib/api-platform/services/forecasting";
import { fraudService } from "@/lib/api-platform/services/fraud";
import { fxService } from "@/lib/api-platform/services/fx";
import { identityService } from "@/lib/api-platform/services/identity";
import { loyaltyService } from "@/lib/api-platform/services/loyalty";
import { mapsService } from "@/lib/api-platform/services/maps";
import { marketplaceService } from "@/lib/api-platform/services/marketplace";
import { mediaService } from "@/lib/api-platform/services/media";
import { notificationsService } from "@/lib/api-platform/services/notifications";
import { paymentsService } from "@/lib/api-platform/services/payments";
import { pushService } from "@/lib/api-platform/services/push";
import { recommendationsService } from "@/lib/api-platform/services/recommendations";
import { shippingService } from "@/lib/api-platform/services/shipping";
import { stockService } from "@/lib/api-platform/services/stock";
import { storageService } from "@/lib/api-platform/services/storage";
import { taxService } from "@/lib/api-platform/services/tax";
import { whatsappService } from "@/lib/api-platform/services/whatsapp";

export const SERVICE_MODULES: ServiceModule[] = [
  paymentsService,
  shippingService,
  barcodeService,
  accountingService,
  stockService,
  crmService,
  analyticsService,
  notificationsService,
  storageService,
  taxService,
  identityService,
  fraudService,
  forecastingService,
  marketplaceService,
  chatbotService,
  loyaltyService,
  recommendationsService,
  documentsService,
  billsService,
  whatsappService,
  pushService,
  mapsService,
  mediaService,
  aiService,
  fxService,
];
