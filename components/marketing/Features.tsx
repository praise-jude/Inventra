"use client";

import {
  Boxes,
  ScanBarcode,
  Barcode,
  ArrowLeftRight,
  Warehouse,
  Users,
  BookUser,
  FileText,
  Receipt,
  LineChart,
  BarChart3,
  CloudUpload,
  ShieldCheck,
  Building2,
  Gauge,
  BellRing,
  Smartphone,
  Lock,
  Search,
  Download,
  Package,
  Code2,
  Store,
  QrCode,
  Wallet,
  ScanLine,
  MessageCircle,
  Truck,
  Printer,
  Mail,
  ClipboardCheck,
  History,
  Calculator,
  WifiOff,
} from "lucide-react";
import { MotionStagger, fadeUpItem } from "./MotionSection";
import { motion } from "framer-motion";

// Only features that work today. Before adding one here, check it exists in
// the app: this list feeds what Google and customers are told we do.
const FEATURES = [
  { icon: Boxes, title: "Inventory Management", desc: "Track stock levels and product catalogs in real time." },
  { icon: ScanBarcode, title: "POS System", desc: "Ring up sales fast at the till, on a computer or phone." },
  { icon: QrCode, title: "QR & Transfer Payments", desc: "Customers scan your QR code or pay into your own account number. Payments are confirmed automatically, no screenshots." },
  { icon: Wallet, title: "Live Payments Page", desc: "See every payment the moment it lands, today's total, and link each one to its sale. Branches see theirs too." },
  { icon: Store, title: "Online Shop", desc: "Your own shop link. Customers order and pay online or on WhatsApp, and pick a delivery area with its price." },
  { icon: ScanLine, title: "Scan & Go", desc: "Shoppers scan products in your store with their phone, pay, and show an exit pass at the door." },
  { icon: Barcode, title: "Barcode Generator & Scanner", desc: "Generate, print, and scan barcodes for every product." },
  { icon: MessageCircle, title: "WhatsApp Receipts", desc: "Send the customer their receipt on WhatsApp in one tap, or print it." },
  { icon: Printer, title: "Receipt Printing", desc: "Print 58mm, 80mm or A4 receipts with your own footer message." },
  { icon: BookUser, title: "Debt Book & Reminders", desc: "Track who owes you and send polite payment reminders by email or WhatsApp." },
  { icon: Truck, title: "One-Tap Supplier Reorder", desc: "See what's running low and how much sold in 30 days, then send the order to your supplier on WhatsApp." },
  { icon: Mail, title: "Daily Owner Report", desc: "Get today's sales, profit and alerts in your email every evening, even when you're away from the shop." },
  { icon: BellRing, title: "Low Stock Alerts", desc: "Get notified before you run out of your best-selling items." },
  { icon: ArrowLeftRight, title: "Stock Transfer", desc: "Move inventory between branches and warehouses with full audit trails." },
  { icon: Warehouse, title: "Warehouse Management", desc: "Manage multiple warehouses and locations from a single view." },
  { icon: Building2, title: "Multi-Branch", desc: "Run and compare multiple store locations from one account." },
  { icon: Users, title: "Customer Management", desc: "Keep customer profiles, purchase history, and contact info organized." },
  { icon: FileText, title: "Invoices", desc: "Create and send professional invoices in a couple of clicks." },
  { icon: Receipt, title: "Expenses", desc: "Log business expenses and see exactly where your money goes." },
  { icon: Package, title: "Supply Records", desc: "Record supplier deliveries and update stock automatically." },
  { icon: Calculator, title: "Cash Register", desc: "Open and close the till each day and see if the cash matches the sales." },
  { icon: LineChart, title: "Profit Analytics", desc: "Understand margins and profitability by product, branch, or period." },
  { icon: BarChart3, title: "Business Reports", desc: "Generate detailed reports for sales, stock, and performance." },
  { icon: Gauge, title: "Real-Time Dashboard", desc: "See sales, stock, and cash flow update live as it happens." },
  { icon: WifiOff, title: "Offline Selling", desc: "No network? Keep selling. Sales wait on the phone or computer and send themselves when the network is back." },
  { icon: CloudUpload, title: "Real-Time Sync", desc: "Changes on web and mobile stay in sync automatically across every device." },
  { icon: ShieldCheck, title: "Role-Based Access", desc: "Give staff exactly the permissions they need, nothing more." },
  { icon: ClipboardCheck, title: "Approvals", desc: "Discounts, voided sales and deletions by staff wait for the owner's OK." },
  { icon: History, title: "Audit Log", desc: "See who did what and when, for every sensitive action." },
  { icon: Lock, title: "Secure Login", desc: "Two-factor authentication, encrypted sessions, and per-staff accounts." },
  { icon: Search, title: "Fast Search", desc: "Find any product, sale, or customer instantly, typo-tolerant search included." },
  { icon: Download, title: "Export Reports", desc: "Export to Excel, CSV, or PDF whenever you need a copy of your records." },
  { icon: Smartphone, title: "Mobile App", desc: "Manage your business on the go with the Royal Inventra Android app." },
  { icon: Code2, title: "API Access", desc: "Connect Inventra to your other tools with a documented REST API." },
];

export function Features() {
  return (
    <section id="features" className="mx-auto max-w-7xl px-5 py-24 sm:px-8">
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-[32px] font-extrabold tracking-tight text-text sm:text-[40px]">
          Everything your business needs
        </h2>
        <p className="mt-4 text-[16px] leading-relaxed text-text-2">
          One platform to manage inventory, sales, customers, and operations — built for
          businesses that move fast.
        </p>
      </div>

      <MotionStagger className="mt-14 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, desc }) => (
          <motion.div
            key={title}
            variants={fadeUpItem}
            className="group rounded-2xl border border-border bg-surface p-5 transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-1 hover:border-accent/40 hover:shadow-[var(--shadow)]"
          >
            <span
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl transition-transform duration-300 group-hover:scale-110"
              style={{ background: "var(--accent-weak)", color: "var(--accent-text)" }}
            >
              <Icon size={20} />
            </span>
            <h3 className="mt-4 text-[15.5px] font-bold text-text">{title}</h3>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-text-2">{desc}</p>
          </motion.div>
        ))}
      </MotionStagger>
    </section>
  );
}
