import "server-only";
import type { ServiceModule } from "@/lib/api-platform/types";
import { accountingService } from "@/lib/api-platform/services/accounting";
import { analyticsService } from "@/lib/api-platform/services/analytics";
import { barcodeService } from "@/lib/api-platform/services/barcode";
import { chatbotService } from "@/lib/api-platform/services/chatbot";
import { crmService } from "@/lib/api-platform/services/crm";
import { documentsService } from "@/lib/api-platform/services/documents";
import { forecastingService } from "@/lib/api-platform/services/forecasting";
import { fraudService } from "@/lib/api-platform/services/fraud";
import { identityService } from "@/lib/api-platform/services/identity";
import { loyaltyService } from "@/lib/api-platform/services/loyalty";
import { marketplaceService } from "@/lib/api-platform/services/marketplace";
import { notificationsService } from "@/lib/api-platform/services/notifications";
import { paymentsService } from "@/lib/api-platform/services/payments";
import { recommendationsService } from "@/lib/api-platform/services/recommendations";
import { shippingService } from "@/lib/api-platform/services/shipping";
import { stockService } from "@/lib/api-platform/services/stock";
import { storageService } from "@/lib/api-platform/services/storage";
import { taxService } from "@/lib/api-platform/services/tax";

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
];
