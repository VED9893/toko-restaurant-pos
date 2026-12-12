import { registerCoreServices } from './core'
import { registerTableServices } from './tables'
import { registerMenuServices } from './menu'
import { registerOrderServices } from './orders'
import { registerKotServices } from './kot'
import { registerBillingServices } from './billing'
import { registerQrServices } from './qr'
import { registerInventoryServices } from './inventory'
import { registerPurchaseServices } from './purchases'
import { registerCustomerServices } from './customers'
import { registerDeliveryServices } from './delivery'
import { registerExpenseServices } from './expenses'
import { registerStaffServices } from './staff'
import { registerPrinterServices } from './printers'
import { registerReportServices } from './reports'

let registered = false

export function registerAllServices(): void {
  if (registered) return
  registered = true
  registerCoreServices()
  registerTableServices()
  registerMenuServices()
  registerOrderServices()
  registerKotServices()
  registerBillingServices()
  registerQrServices()
  registerInventoryServices()
  registerPurchaseServices()
  registerCustomerServices()
  registerDeliveryServices()
  registerExpenseServices()
  registerStaffServices()
  registerPrinterServices()
  registerReportServices()
}
