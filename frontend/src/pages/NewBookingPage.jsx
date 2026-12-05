import { useState, useEffect, useRef, useMemo } from 'react'
import { useParams, useNavigate, Link, useSearchParams, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useCreateBooking, useSaveBooking, usePushBookingToApi } from '../hooks/useBookings'
import { getActiveVendors } from '../api/apiSettings.api'
import { bookingsApi } from '../api/bookings.api'
import { sendersApi } from '../api/senders.api'
import { receiversApi } from '../api/receivers.api'
import { productsApi } from '../api/products.api'
import { countryCodesApi } from '../api/countryCodes.api'
import { systemSettingsApi } from '../api/systemSettings.api'
import { customersApi } from '../api/customers.api'
import { calculateVendorRate, getVendorServices } from '../api/rates.api'
import api from '../api/axios'
import CountryAutocompleteInput from '../components/CountryAutocompleteInput'
import { getFullCountryName, getCountryCode } from '../utils/countryUtils'
import {
  ArrowLeft,
  User,
  MapPin,
  Package,
  Truck,
  Save,
  Loader2,
  Plug,
  FileText,
  ChevronDown,
  DollarSign,
  Shield,
  Settings,
  HelpCircle,
  Check,
  Send,
  Plus,
  Trash2,
  Receipt,
  Lock,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  Sparkles,
  AlertCircle,
  TrendingUp,
  Upload,
  X,
  FileCheck
} from 'lucide-react'
import toast from 'react-hot-toast'

const INITIAL_FORM = {
  // Customer Identification
  customer_id: null,
  customer_name: 'Walk-in Customer',
  customer_type: 'walkin',
  // Step 1 — Sender
  sender_name: '',
  sender_company: '',
  sender_email: '',
  sender_phone: '',
  sender_phone_2: '',
  sender_address: '',
  sender_address_2: '',
  sender_city: '',
  sender_pincode: '',
  sender_state: '',
  sender_country: 'INDIA',
  sender_gstin_type: '',
  sender_gstin_no: '',
  // Step 1 — Receiver
  receiver_name: '',
  receiver_company: '',
  receiver_email: '',
  receiver_phone: '',
  receiver_phone_2: '',
  receiver_address: '',
  receiver_address_2: '',
  receiver_city: '',
  receiver_pincode: '',
  receiver_state: '',
  receiver_country: '',
  receiver_gstin_type: '',
  receiver_gstin_no: '',
  // Step 2 — Package
  package_type: 'parcel',
  weight: '',
  length: '',
  breadth: '',
  height: '',
  no_of_pieces: '1',
  volumetric_weight: '',
  chargeable_weight: '',
  actual_weight: '',
  content_description: '',
  declared_value: '',
  is_fragile: false,
  // Step 2 — Invoice / Export
  invoice_no: '',
  invoice_date: '',
  invoice_currency: 'INR',
  hs_code: '',
  export_reason: 'GIFT',
  invoice_note: 'GIFT',
  terms_of_trade: 'CIF',
  // eAWB Details
  eawb_no: '',
  eawb_date: '',
  eawb_exp_date: '',
  // Additional Charges
  additional_discount: '',
  additional_freight: '',
  additional_insurance: '',
  additional_other_charges: '',
  additional_specify_charges: '',
  // Step 3 — Courier / Vendor
  courier_provider_id: '',
  vendor_config_id: '',
  vendor_code: '',
  service_code: '',
  product_code: '',
  payment_mode: 'prepaid',
  rate_per_kg: '',
  shipping_charge: '',
  extra_charge: '',
  final_chargeable_weight: '',
  total_amount: '',
  order_reference: '',
  remarks: '',
  is_cod: false,
  cod_amount: '',
  // Buyer Details
  buyer_name: '',
  buyer_person_type: 'Individual',
  buyer_address1: '',
  buyer_address2: '',
  buyer_pincode: '',
  buyer_city: '',
  buyer_state: '',
  buyer_telephone: '',
  buyer_mobile: '',
  buyer_email: '',
  buyer_country_code: '',
  buyer_destination_code: '',
  buyer_iec_no: '',
  // GST & Manifest
  gst_invoice: '0',
  lut_igst: 'N',
  total_igst: '',
  bank_ad_code: '',
  bank_account: '',
  bank_ifsc: '',
  lut_number: '',
  exchange_rate: '',
  manifest_firm: '',
  manifest_nfei: '1',
  pay_of_igst: '',
  manifest_ecommerce: '0',
  meis_scheme: '0',
  manifest_format: 'C2C',
  manifest_iec_no: '',
  lut_issue_date: '',
  lut_till_date: '',
  // Advanced Config
  company_code: '',
  is_commercial: '',
  csb_type: '',
  otp: '',
  lsp_type: '',
  required_performa: '',
  required_label: '',
  // KYC Document
  kyc_file_url: '',
  kyc_doc_name: '',
  kyc_file_url_2: '',
  kyc_doc_name_2: '',
  kyc_details: null,
  // Rate sheet destination variant
  destination_variant: '',
  duty_paid: '',
  is_remote: '',
  remote_status: ''
}

export default function NewBookingPage() {
  const navigate = useNavigate()
  const createBooking = useCreateBooking()
  const saveBookingMutation = useSaveBooking()
  const pushToApiMutation = usePushBookingToApi()
  const [form, setForm] = useState(INITIAL_FORM)
  const [submitting, setSubmitting] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [pushError, setPushError] = useState(null)

  // Custom input mode toggles for vendor, service, and product codes
  const [customVendorMode, setCustomVendorMode] = useState(false)
  const [customServiceMode, setCustomServiceMode] = useState(false)
  const [customProductMode, setCustomProductMode] = useState(false)

  // Form collapse toggles
  const [showShipmentInvoice, setShowShipmentInvoice] = useState(true)

  // Bill-only fields (NOT sent to API)
  const [finalChargeableWeight, setFinalChargeableWeight] = useState('')
  const [extraCharge, setExtraCharge] = useState('')

  // Ref for auto-focus on new invoice row
  const invoiceDescRefs = useRef([])
  const prevPiecesRef = useRef('1')
  const isPopulatingFromRequestRef = useRef(false)

  // Parcels detail state synced with no_of_pieces
  const [parcels, setParcels] = useState([
    { parcel_no: 1, box_no: '1', weight: '', length: '', breadth: '', height: '', volumetric_weight: '', chargeable_weight: '' }
  ])

  // KYC Document upload state
  const [kycUploading, setKycUploading] = useState(false)
  const [kycUploading2, setKycUploading2] = useState(false)
  const [kycFileName, setKycFileName] = useState('')
  const [kycFileName2, setKycFileName2] = useState('')

  const handleKycUpload = async (e, slot = 1) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (slot === 1) setKycUploading(true)
    else setKycUploading2(true)
    try {
      const fd = new FormData()
      fd.append('document', file)
      const res = await bookingsApi.uploadDocument(fd)
      if (res.data?.success) {
        const docType = form.sender_gstin_type || 'Aadhaar Number'
        const docNo = form.sender_gstin_no || '123456781234'
        const fullPath = `https://purple-raccoon-753399.hostingersite.com${res.data.fileUrl}`
        
        if (slot === 1) {
          setKycFileName(file.name)
          setForm(prev => {
            const file2Url = prev.kyc_file_url_2 ? `https://purple-raccoon-753399.hostingersite.com${prev.kyc_file_url_2}` : fullPath
            const kycArr = [
              {
                document_type: docType,
                document_no: docNo,
                document_sub_type: 'doc_1',
                document_name: file.name,
                file_path: fullPath
              },
              {
                document_type: docType,
                document_no: docNo,
                document_sub_type: 'doc_2',
                document_name: prev.kyc_doc_name_2 || file.name,
                file_path: file2Url
              }
            ]
            return {
              ...prev,
              kyc_file_url: res.data.fileUrl,
              kyc_doc_name: file.name,
              kyc_details: JSON.stringify(kycArr)
            }
          })
        } else {
          setKycFileName2(file.name)
          setForm(prev => {
            const file1Url = prev.kyc_file_url ? `https://purple-raccoon-753399.hostingersite.com${prev.kyc_file_url}` : fullPath
            const kycArr = [
              {
                document_type: docType,
                document_no: docNo,
                document_sub_type: 'doc_1',
                document_name: prev.kyc_doc_name || file.name,
                file_path: file1Url
              },
              {
                document_type: docType,
                document_no: docNo,
                document_sub_type: 'doc_2',
                document_name: file.name,
                file_path: fullPath
              }
            ]
            return {
              ...prev,
              kyc_file_url_2: res.data.fileUrl,
              kyc_doc_name_2: file.name,
              kyc_details: JSON.stringify(kycArr)
            }
          })
        }
        toast.success(`KYC document ${slot} uploaded: ${file.name}`)
      } else {
        toast.error('KYC upload failed')
      }
    } catch (err) {
      toast.error('KYC upload error: ' + (err.response?.data?.message || err.message))
    } finally {
      if (slot === 1) setKycUploading(false)
      else setKycUploading2(false)
    }
  }

  const removeKycDoc = (slot = 1) => {
    if (slot === 1) {
      setKycFileName('')
      setForm(prev => ({
        ...prev,
        kyc_file_url: '',
        kyc_doc_name: '',
        kyc_details: prev.kyc_file_url_2 ? JSON.stringify([{
          document_type: prev.sender_gstin_type || 'Aadhaar Number',
          document_no: prev.sender_gstin_no || '123456781234',
          document_sub_type: 'doc_1',
          document_name: prev.kyc_doc_name_2,
          file_path: `https://purple-raccoon-753399.hostingersite.com${prev.kyc_file_url_2}`
        }]) : null
      }))
    } else {
      setKycFileName2('')
      setForm(prev => ({
        ...prev,
        kyc_file_url_2: '',
        kyc_doc_name_2: '',
        kyc_details: prev.kyc_file_url ? JSON.stringify([{
          document_type: prev.sender_gstin_type || 'Aadhaar Number',
          document_no: prev.sender_gstin_no || '123456781234',
          document_sub_type: 'doc_1',
          document_name: prev.kyc_doc_name,
          file_path: `https://purple-raccoon-753399.hostingersite.com${prev.kyc_file_url}`
        }]) : null
      }))
    }
  }

  // Invoice items state — default unit_type from last invoice if available
  const getLastUsedUnitType = () => {
    try {
      const stored = localStorage.getItem('lastInvoiceUnitType')
      if (stored) return stored
    } catch {}
    return 'PCS'
  }
  const [invoiceItems, setInvoiceItems] = useState([
    { sr_no: 1, box_no: '1', description: '', hs_code: '', unit_type: getLastUsedUnitType(), quantity: '', unit_weight: '00', cost: '', unit_rates: '', amount: '' }
  ])

  const addInvoiceItem = () => {
    setInvoiceItems(prev => {
      const lastBoxNo = prev.length > 0 ? prev[prev.length - 1].box_no : '1'
      // Carry forward unit_type from last row, or from localStorage
      const lastUnitType = prev.length > 0 ? (prev[prev.length - 1].unit_type || getLastUsedUnitType()) : getLastUsedUnitType()
      return [
        ...prev,
        { sr_no: prev.length + 1, box_no: lastBoxNo, description: '', hs_code: '', unit_type: lastUnitType, quantity: '', unit_weight: '00', cost: '', unit_rates: '', amount: '' }
      ]
    })
  }

  const removeInvoiceItem = (index) => {
    if (invoiceItems.length <= 1) return
    setInvoiceItems(prev => {
      const updated = prev.filter((_, i) => i !== index).map((item, i) => ({ ...item, sr_no: i + 1 }))
      const itemDescriptions = updated.map(i => (i.description || '').trim()).filter(Boolean)
      const derived = itemDescriptions.join(', ')
      setForm(f => ({ ...f, content_description: derived }))
      return updated
    })
  }

  const updateInvoiceItem = (index, field, value) => {
    setInvoiceItems(prev => {
      const updated = [...prev]
      let val = value
      if (typeof val === 'string' && !['quantity', 'unit_weight', 'cost', 'unit_rates', 'amount', 'unit_type'].includes(field)) {
        val = val.toUpperCase()
      }
      updated[index] = { ...updated[index], [field]: val }

      // Auto-detect HSN code if description matches a saved product
      if (field === 'description' && val) {
        const cleanVal = String(val).trim().toLowerCase()
        const matched = allProducts.find(p => p.name?.toLowerCase().trim() === cleanVal)
        if (matched && matched.hs_code) {
          updated[index].hs_code = matched.hs_code
        }
      }

      if (field === 'description') {
        const itemDescriptions = updated.map(i => i.description).filter(Boolean)
        const derived = itemDescriptions.join(', ')
        setForm(prev => ({
          ...prev,
          content_description: derived
        }))
      }

      // Auto-calculate amount = quantity * unit_rates (or cost)
      if (field === 'quantity' || field === 'unit_rates' || field === 'cost') {
        const qty = parseFloat(field === 'quantity' ? value : updated[index].quantity) || 1
        const rate = parseFloat(field === 'unit_rates' ? value : (field === 'cost' ? value : (updated[index].unit_rates || updated[index].cost || 0))) || 0
        if (rate > 0) {
          updated[index].amount = (qty * rate).toFixed(2)
          if (!updated[index].unit_rates && updated[index].cost) {
            updated[index].unit_rates = updated[index].cost
          }
        } else {
          updated[index].amount = '0.00'
        }
      } else if (field === 'amount') {
        const qty = parseFloat(updated[index].quantity) || 1
        const amt = parseFloat(value) || 0
        if (amt > 0 && qty > 0) {
          updated[index].unit_rates = (amt / qty).toFixed(2)
        } else {
          updated[index].unit_rates = '0.00'
        }
      }
      return updated
    })
  }

  const invoiceTotalWeight = invoiceItems.reduce((sum, item) => sum + (parseFloat(item.unit_weight) || 0) * (parseFloat(item.quantity) || 0), 0)
  const invoiceTotalAmount = invoiceItems.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0)

  // Fetch active vendors for vendor API selection
  const { data: vendorsData } = useQuery({
    queryKey: ['active-vendors'],
    queryFn: getActiveVendors
  })
  const activeVendors = vendorsData?.vendors || []

  const { data: countryCodesData } = useQuery({
    queryKey: ['country-codes'],
    queryFn: () => countryCodesApi.getAll().then(res => res.data)
  })
  const countryList = countryCodesData?.countryCodes || []
  const countryLookupMap = countryCodesData?.lookupMap || {}

  // Senders for autocomplete
  const { data: sendersData } = useQuery({
    queryKey: ['senders'],
    queryFn: () => sendersApi.getAll().then(res => res.data)
  })
  const allSenders = useMemo(() => {
    const map = new Map()
    for (const s of (sendersData?.senders || [])) {
      const key = (s.name || '').trim().toLowerCase()
      if (key && !map.has(key)) map.set(key, s)
    }
    return Array.from(map.values())
  }, [sendersData])
  const [senderSuggestionsOpen, setSenderSuggestionsOpen] = useState(false)
  const senderContainerRef = useRef(null)

  // Receivers for autocomplete
  const { data: receiversData } = useQuery({
    queryKey: ['receivers'],
    queryFn: () => receiversApi.getAll().then(res => res.data)
  })
  const allReceivers = useMemo(() => {
    const map = new Map()
    for (const r of (receiversData?.receivers || [])) {
      const key = (r.name || '').trim().toLowerCase()
      if (key && !map.has(key)) map.set(key, r)
    }
    return Array.from(map.values())
  }, [receiversData])
  const [receiverSuggestionsOpen, setReceiverSuggestionsOpen] = useState(false)
  const receiverContainerRef = useRef(null)

  // Products query for invoice item autocomplete
  const { data: productsData } = useQuery({
    queryKey: ['products'],
    queryFn: () => productsApi.getAll().then(res => res.data)
  })
  const allProducts = productsData?.products || []
  const [activeItemSuggestionIndex, setActiveItemSuggestionIndex] = useState(null)
  const [itemSuggestionHighlight, setItemSuggestionHighlight] = useState(-1)
  const itemSuggestionsRef = useRef(null)
  const itemSuggestionRefs = useRef([])
  const skipBillingRecalcRef = useRef(false)

  // Click outside listener to close autocomplete dropdowns
  useEffect(() => {
    function handleClickOutside(e) {
      if (senderContainerRef.current && !senderContainerRef.current.contains(e.target)) {
        setSenderSuggestionsOpen(false)
      }
      if (receiverContainerRef.current && !receiverContainerRef.current.contains(e.target)) {
        setReceiverSuggestionsOpen(false)
      }
      if (itemSuggestionsRef.current && !itemSuggestionsRef.current.contains(e.target)) {
        setActiveItemSuggestionIndex(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Helper to match products for invoice item description (only when 2+ chars typed)
  const getMatchingProducts = (desc) => {
    if (!desc || desc.trim().length < 2) return []
    const q = desc.trim().toLowerCase()
    const rawDest = (form.receiver_country || '').trim().toUpperCase()
    const destCode = resolveCountryCode(rawDest) || rawDest

    return allProducts.filter(p => {
      const nameMatch = (p.name || '').toLowerCase().includes(q)
      const hsMatch = (p.hs_code || '').includes(q)
      if (!nameMatch && !hsMatch) return false

      // Match destination country or global products
      const pCountry = (p.country || '').trim().toUpperCase()
      if (!pCountry || pCountry === 'ALL') return true
      if (!destCode) return true
      return pCountry === destCode || pCountry === rawDest
    }).slice(0, 6)
  }

  // Select Product for Invoice Item (Autofills Description and HSN Code, and syncs content_description)
  const selectProductForItem = (idx, product) => {
    const fullName = (product.name || '').toUpperCase()
    setInvoiceItems(prev => {
      const updated = [...prev]
      if (updated[idx]) {
        updated[idx] = {
          ...updated[idx],
          description: fullName,
          hs_code: product.hs_code || updated[idx].hs_code || ''
        }
      }
      const itemDescriptions = updated.map(i => (i.description || '').trim()).filter(Boolean)
      const derived = itemDescriptions.join(', ')
      setForm(f => ({ ...f, content_description: derived }))
      return updated
    })
    setActiveItemSuggestionIndex(null)
    toast.success(`Selected "${product.name}" (HSN: ${product.hs_code})`)
    // After product autofill, focus the Unit select (skip HSN since it's auto-filled)
    setTimeout(() => {
      const unitSelect = document.querySelector(`[data-invoice-unit="${idx}"]`)
      if (unitSelect) unitSelect.focus()
    }, 50)
  }

  // Filtered Senders Autocomplete
  const filteredSenders = useMemo(() => {
    if (!form.sender_name || form.sender_name.trim().length < 1) return []
    const q = form.sender_name.toLowerCase().trim()
    return allSenders.filter(s =>
      (s.name || '').toLowerCase().includes(q) ||
      (s.company || '').toLowerCase().includes(q) ||
      (s.phone || '').includes(q) ||
      (s.city || '').toLowerCase().includes(q)
    ).slice(0, 8)
  }, [allSenders, form.sender_name])

  // Filtered Receivers Autocomplete
  const filteredReceivers = useMemo(() => {
    if (!form.receiver_name || form.receiver_name.trim().length < 1) return []
    const q = form.receiver_name.toLowerCase().trim()
    return allReceivers.filter(r =>
      (r.name || '').toLowerCase().includes(q) ||
      (r.company || '').toLowerCase().includes(q) ||
      (r.phone || '').includes(q) ||
      (r.city || '').toLowerCase().includes(q)
    ).slice(0, 8)
  }, [allReceivers, form.receiver_name])

  // Normalize document type from DB to match dropdown <option> values exactly
  const normalizeDocType = (raw, isSender = true) => {
    if (!raw) return ''
    const upper = String(raw).trim().toUpperCase()
    // Sender doc type options
    const senderMap = {
      'GSTIN': 'GSTIN', 'GST': 'GSTIN',
      'PAN': 'PAN', 'PAN CARD': 'PAN',
      'AADHAAR NUMBER': 'Aadhaar Number', 'AADHAAR': 'Aadhaar Number', 'AADHAR': 'Aadhaar Number', 'AADHAR NUMBER': 'Aadhaar Number',
      'PASSPORT': 'Passport',
      'VOTER ID': 'Voter ID', 'VOTER': 'Voter ID',
      'DRIVING LICENSE': 'Driving License', 'DRIVING LICENCE': 'Driving License', 'DL': 'Driving License'
    }
    // Receiver doc type options
    const receiverMap = {
      'TAX ID': 'Tax ID', 'TAXID': 'Tax ID', 'TAX': 'Tax ID',
      'VAT': 'VAT',
      'PASSPORT': 'Passport',
      'AADHAAR NUMBER': 'Aadhaar Number', 'AADHAAR': 'Aadhaar Number', 'AADHAR': 'Aadhaar Number', 'AADHAR NUMBER': 'Aadhaar Number',
      'PAN': 'PAN', 'PAN CARD': 'PAN',
      'GSTIN': 'GSTIN', 'GST': 'GSTIN'
    }
    const map = isSender ? senderMap : receiverMap
    return map[upper] || raw.trim()
  }

  // Select Sender Handler
  const handleSelectSender = (sender) => {
    setForm(prev => ({
      ...prev,
      sender_name: (sender.name || '').toUpperCase(),
      sender_company: (sender.company || '').toUpperCase(),
      sender_phone: sender.phone || '',
      sender_phone_2: sender.phone_2 || '',
      sender_email: sender.email || '',
      sender_address: (sender.address || '').toUpperCase(),
      sender_address_2: (sender.address_2 || '').toUpperCase(),
      sender_city: (sender.city || '').toUpperCase(),
      sender_pincode: (sender.pincode || '').toUpperCase(),
      sender_state: (sender.state || '').toUpperCase(),
      sender_country: (getFullCountryName(sender.country) || 'INDIA').toUpperCase(),
      sender_gstin_type: normalizeDocType(sender.gstin_type, true),
      sender_gstin_no: (sender.gstin_no || '').toUpperCase()
    }))
    setSenderSuggestionsOpen(false)
    toast.success(`Autofilled details for sender "${sender.name}"!`)
  }


  // Select Receiver Handler
  const handleSelectReceiver = (receiver) => {
    setForm(prev => ({
      ...prev,
      receiver_name: (receiver.name || '').toUpperCase(),
      receiver_company: (receiver.company || '').toUpperCase(),
      receiver_phone: receiver.phone || '',
      receiver_phone_2: receiver.phone_2 || '',
      receiver_email: receiver.email || '',
      receiver_address: (receiver.address || '').toUpperCase(),
      receiver_address_2: (receiver.address_2 || '').toUpperCase(),
      receiver_city: (receiver.city || '').toUpperCase(),
      receiver_pincode: (receiver.pincode || '').toUpperCase(),
      receiver_state: (receiver.state || '').toUpperCase(),
      receiver_country: (getFullCountryName(receiver.country) || '').toUpperCase(),
      receiver_gstin_type: normalizeDocType(receiver.gstin_type, false),
      receiver_gstin_no: (receiver.gstin_no || '').toUpperCase()
    }))
    setReceiverSuggestionsOpen(false)
    toast.success(`Autofilled details for receiver "${receiver.name}"!`)
  }
  const resolveCountryCode = (val) => {
    if (!val) return ''
    const clean = val.trim().toUpperCase()
    if (clean === 'UK' || clean === 'GB' || clean === 'GBR' || clean === 'UNITED KINGDOM' || clean === 'GREAT BRITAIN' || clean === 'ENGLAND') {
      return 'GB'
    }
    if (clean === 'USA' || clean === 'US' || clean === 'UNITED STATES' || clean === 'UNITED STATES OF AMERICA' || clean === 'AMERICA') {
      return 'US'
    }
    const res = getCountryCode(val, countryList) || countryLookupMap[clean] || clean
    if (res === 'UK') return 'GB'
    return res
  }

  // Edit Mode or Pre-fill from URL params
  const { id: paramId } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const editId = paramId || searchParams.get('edit') || searchParams.get('id')
  const fromRequestId = searchParams.get('from_request') || location.state?.requestData?.id || null
  const requestAwb = searchParams.get('request_awb') || location.state?.requestData?.request_awb || null

  // Fetch existing booking when editing
  const { data: editBookingData, isLoading: loadingEditBooking } = useQuery({
    queryKey: ['booking-edit', editId],
    queryFn: async () => {
      const res = await bookingsApi.getById(editId)
      return res.data?.booking
    },
    enabled: !!editId
  })

  // Fetch System Settings (e.g. allow_post_push_billing_edit)
  const { data: sysSettingsData } = useQuery({
    queryKey: ['system-settings'],
    queryFn: systemSettingsApi.getAll
  })
  const allowPostPushEdit = sysSettingsData?.settings?.allow_post_push_billing_edit !== false
  const isRatesApiEnabled = sysSettingsData?.settings?.enable_rates_api === true

  const isLocked = !!editBookingData?.is_locked
  const isGeneralLocked = isLocked
  const isBillingLocked = isLocked && !allowPostPushEdit

  // Fetch registered customers list for booking customer selector
  const { data: customersResp } = useQuery({
    queryKey: ['customers-list'],
    queryFn: () => customersApi.getAll({ limit: 200 })
  })
  const registeredCustomers = customersResp?.data?.customers || []

  // Selected Registered Customer object
  const selectedCustomerObj = useMemo(() => {
    if (!form.customer_id) return null
    return registeredCustomers.find(c => c.id === parseInt(form.customer_id))
  }, [form.customer_id, registeredCustomers])

  // Fallback query if opened via from_request but location.state is missing (e.g. page refresh)
  const { data: fetchedRequestData } = useQuery({
    queryKey: ['booking-request-detail', fromRequestId],
    queryFn: async () => {
      const res = await api.get(`/booking-requests/${fromRequestId}`)
      return res.data?.request
    },
    enabled: !!fromRequestId && !location.state?.requestData
  })

  // Pre-fill form when editing an existing shipment
  useEffect(() => {
    if (!editBookingData) return
    skipBillingRecalcRef.current = true
    const b = editBookingData
    const sender = b.senders || {}
    const receiver = b.receivers || {}

    setForm(prev => ({
      ...prev,
      id: b.id,
      customer_id: b.customer_id || null,
      customer_name: b.customer_name || (b.customer_type === 'walkin' ? 'Walk-in Customer' : (sender.name || b.sender_name || 'Walk-in Customer')),
      customer_type: b.customer_type || (b.customer_id ? 'registered' : 'walkin'),
      sender_name: sender.name || b.sender_name || '',
      sender_company: b.sender_company || sender.company || '',
      sender_email: sender.email || b.sender_email || '',
      sender_phone: sender.phone || b.sender_phone || '',
      sender_phone_2: sender.phone_2 || b.sender_phone_2 || '',
      sender_address: sender.address || b.sender_address || '',
      sender_address_2: b.sender_address_2 || '',
      sender_city: sender.city || b.sender_city || '',
      sender_pincode: sender.pincode || b.sender_pincode || '',
      sender_state: sender.state || b.sender_state || '',
      sender_country: (getFullCountryName(sender.country || b.sender_country) || 'INDIA').toUpperCase(),
      sender_gstin_type: normalizeDocType(b.sender_gstin_type || sender.gstin_type, true),
      sender_gstin_no: b.sender_gstin_no || sender.gstin_no || '',

      receiver_name: receiver.name || b.receiver_name || '',
      receiver_company: b.receiver_company || receiver.company || '',
      receiver_email: receiver.email || b.receiver_email || '',
      receiver_phone: receiver.phone || b.receiver_phone || '',
      receiver_phone_2: receiver.phone_2 || b.receiver_phone_2 || '',
      receiver_address: receiver.address || b.receiver_address || '',
      receiver_address_2: b.receiver_address_2 || '',
      receiver_city: receiver.city || b.receiver_city || '',
      receiver_pincode: receiver.pincode || b.receiver_pincode || '',
      receiver_state: receiver.state || b.receiver_state || '',
      receiver_country: (getFullCountryName(receiver.country || b.receiver_country) || '').toUpperCase(),
      receiver_gstin_type: normalizeDocType(b.receiver_gstin_type || receiver.gstin_type, false),
      receiver_gstin_no: b.receiver_gstin_no || receiver.gstin_no || '',

      courier_provider_id: b.courier_provider_id || '',
      vendor_config_id: b.vendor_config_id || '',
      vendor_code: b.vendor_code || '',
      service_code: b.service_code || '',
      product_code: b.product_code || '',

      package_type: b.package_type || 'parcel',
      weight: String(b.weight || ''),
      length: String(b.length || ''),
      breadth: String(b.breadth || ''),
      height: String(b.height || ''),
      no_of_pieces: String(b.no_of_pieces || '1'),
      volumetric_weight: String(b.volumetric_weight || ''),
      chargeable_weight: String(b.chargeable_weight || ''),
      actual_weight: String(b.weight || ''),
      content_description: b.content_description || '',
      declared_value: String(b.declared_value || ''),
      cod_amount: String(b.cod_amount || ''),
      is_fragile: !!b.is_fragile,

      invoice_type: b.invoice_type || 'INVOICE',
      invoice_currency: b.invoice_currency || 'INR',
      terms_of_trade: b.terms_of_trade || 'CIF',
      invoice_note: b.invoice_note || '',
      hs_code: b.hs_code || '',
      export_reason: b.export_reason || '',

      payment_mode: b.payment_mode || 'prepaid',
      rate_per_kg: String(b.rate_per_kg || ''),
      shipping_charge: String(b.shipping_charge || ''),
      extra_charge: String(b.extra_charge || ''),
      final_chargeable_weight: String(b.final_chargeable_weight || b.chargeable_weight || ''),
      order_reference: b.order_reference || '',
      remarks: b.remarks || '',
      kyc_file_url: b.kyc_file_url || '',
      kyc_doc_name: b.kyc_doc_name || '',
      kyc_file_url_2: b.kyc_file_url_2 || '',
      kyc_doc_name_2: b.kyc_doc_name_2 || '',
      kyc_details: b.kyc_details || null,
      duty_paid: b.duty_paid || '',
      is_remote: b.is_remote || '',
      remote_status: b.remote_status || ''
    }))

    if (b.kyc_doc_name || b.kyc_file_url) {
      setKycFileName(b.kyc_doc_name || 'Attached Document 1')
    }
    if (b.kyc_doc_name_2 || b.kyc_file_url_2) {
      setKycFileName2(b.kyc_doc_name_2 || 'Attached Document 2')
    }

    if (b.final_chargeable_weight || b.chargeable_weight) {
      setFinalChargeableWeight(String(b.final_chargeable_weight || b.chargeable_weight))
    }
    if (b.extra_charge !== undefined && b.extra_charge !== null && b.extra_charge !== '') {
      setExtraCharge(String(b.extra_charge))
    }

    if (b.parcels) {
      try {
        const pList = typeof b.parcels === 'string' ? JSON.parse(b.parcels) : b.parcels
        if (Array.isArray(pList) && pList.length > 0) {
          const parsed = pList.map((p, i) => {
            const l = parseFloat(p.length) || 0
            const br = parseFloat(p.breadth || p.width) || 0
            const h = parseFloat(p.height) || 0
            const vol = (l > 0 && br > 0 && h > 0) ? Math.round(((l * br * h) / 5000) * 100) / 100 : 0
            const act = parseFloat(p.weight) || 0
            const maxW = Math.max(act, vol)
            const chg = maxW > 0 ? Math.ceil(maxW) : 0
            return {
              parcel_no: p.parcel_no || i + 1,
              box_no: String(p.box_no || i + 1),
              weight: String(p.weight !== undefined && p.weight !== null ? p.weight : ''),
              length: String(p.length !== undefined && p.length !== null ? p.length : ''),
              breadth: String((p.breadth || p.width) !== undefined && (p.breadth || p.width) !== null ? (p.breadth || p.width) : ''),
              height: String(p.height !== undefined && p.height !== null ? p.height : ''),
              volumetric_weight: (p.volumetric_weight && parseFloat(p.volumetric_weight) > 0)
                ? String(p.volumetric_weight)
                : (vol > 0 ? String(vol) : ''),
              chargeable_weight: (p.chargeable_weight && parseFloat(p.chargeable_weight) > 0)
                ? String(p.chargeable_weight)
                : (chg > 0 ? String(chg) : '')
            }
          })
          setParcels(parsed)
          const sumVol = Math.round(parsed.reduce((sum, p) => sum + (parseFloat(p.volumetric_weight) || 0), 0) * 100) / 100
          setForm(prev => ({
            ...prev,
            no_of_pieces: String(Math.max(parsed.length, parseInt(b.no_of_pieces) || 1)),
            volumetric_weight: sumVol > 0 ? String(sumVol) : String(b.volumetric_weight || '')
          }))
        } else {
          const l = parseFloat(b.length) || 0
          const br = parseFloat(b.breadth) || 0
          const h = parseFloat(b.height) || 0
          const vol = (l > 0 && br > 0 && h > 0) ? Math.round(((l * br * h) / 5000) * 100) / 100 : 0
          const act = parseFloat(b.weight) || 0
          const maxW = Math.max(act, vol)
          const chg = maxW > 0 ? Math.ceil(maxW) : 0
          setParcels([{
            parcel_no: 1,
            box_no: '1',
            weight: String(b.weight || ''),
            length: String(b.length || ''),
            breadth: String(b.breadth || ''),
            height: String(b.height || ''),
            volumetric_weight: vol > 0 ? String(vol) : String(b.volumetric_weight || ''),
            chargeable_weight: String(b.chargeable_weight || (chg > 0 ? chg : ''))
          }])
          if (vol > 0) {
            setForm(prev => ({ ...prev, volumetric_weight: String(vol) }))
          }
        }
      } catch (err) {}
    } else if (b.weight || b.length || b.breadth || b.height) {
      const l = parseFloat(b.length) || 0
      const br = parseFloat(b.breadth) || 0
      const h = parseFloat(b.height) || 0
      const vol = (l > 0 && br > 0 && h > 0) ? Math.round(((l * br * h) / 5000) * 100) / 100 : 0
      const act = parseFloat(b.weight) || 0
      const maxW = Math.max(act, vol)
      const chg = maxW > 0 ? Math.ceil(maxW) : 0
      setParcels([{
        parcel_no: 1,
        box_no: '1',
        weight: String(b.weight || ''),
        length: String(b.length || ''),
        breadth: String(b.breadth || ''),
        height: String(b.height || ''),
        volumetric_weight: vol > 0 ? String(vol) : String(b.volumetric_weight || ''),
        chargeable_weight: String(b.chargeable_weight || (chg > 0 ? chg : ''))
      }])
      if (vol > 0) {
        setForm(prev => ({ ...prev, volumetric_weight: String(vol) }))
      }
    }

    if (b.invoice_items) {
      const items = typeof b.invoice_items === 'string' ? JSON.parse(b.invoice_items) : b.invoice_items
      if (Array.isArray(items) && items.length > 0) {
        setInvoiceItems(items)
      }
    }
  }, [editBookingData])

  useEffect(() => {
    if (!fromRequestId) return
    const prefillFields = [
      'sender_name', 'sender_company', 'sender_email', 'sender_phone',
      'sender_address', 'sender_address_2', 'sender_city', 'sender_pincode',
      'sender_state', 'sender_country', 'sender_gstin_type', 'sender_gstin_no',
      'receiver_name', 'receiver_email', 'receiver_phone',
      'receiver_address', 'receiver_address_2', 'receiver_city', 'receiver_pincode',
      'receiver_state', 'receiver_country', 'receiver_gstin_type', 'receiver_gstin_no',
      'package_type', 'weight', 'length', 'breadth', 'height', 'no_of_pieces',
      'content_description', 'declared_value', 'remarks', 'customer_name'
    ]
    const updates = {}
    prefillFields.forEach(field => {
      const val = searchParams.get(field)
      if (val) {
        if (fromRequestId && field === 'sender_phone') {
          updates['sender_phone_2'] = val
          updates['sender_phone'] = ''
        } else if (field === 'sender_gstin_type') {
          updates[field] = normalizeDocType(val, true)
        } else if (field === 'receiver_gstin_type') {
          updates[field] = normalizeDocType(val, false)
        } else {
          updates[field] = val
        }
      }
    })
    if (Object.keys(updates).length > 0) {
      setForm(prev => ({ ...prev, ...updates }))
    }
  }, [fromRequestId])

  // Pre-fill from request data passed via route state (from BookingRequestsPage) or fetched fallback
  useEffect(() => {
    if (!fromRequestId) return
    const rd = location.state?.requestData || fetchedRequestData
    if (!rd) return

    const custId = rd.customer_id ? parseInt(rd.customer_id) : null
    const custType = custId ? 'registered' : (rd.customer_type || 'walkin')
    const custName = rd.customer_name || (custType === 'walkin' ? 'Walk-in Customer' : (rd.sender_name || 'Walk-in Customer'))

    isPopulatingFromRequestRef.current = true

    // Parse and populate parcels from request data (preserving all multi-box dimensions/weights)
    let parsedParcels = null
    if (rd.parcels) {
      try {
        let pList = rd.parcels
        if (typeof pList === 'string') {
          try { pList = JSON.parse(pList) } catch (e) {}
        }
        if (typeof pList === 'string') {
          try { pList = JSON.parse(pList) } catch (e) {}
        }
        if (Array.isArray(pList) && pList.length > 0) {
          parsedParcels = pList.map((p, i) => ({
            parcel_no: p.parcel_no || i + 1,
            box_no: String(p.box_no || i + 1),
            weight: String(p.weight !== undefined && p.weight !== null ? p.weight : ''),
            length: String(p.length !== undefined && p.length !== null ? p.length : ''),
            breadth: String((p.breadth || p.width) !== undefined && (p.breadth || p.width) !== null ? (p.breadth || p.width) : ''),
            height: String(p.height !== undefined && p.height !== null ? p.height : ''),
            volumetric_weight: String(p.volumetric_weight !== undefined && p.volumetric_weight !== null ? p.volumetric_weight : ''),
            chargeable_weight: String(p.chargeable_weight !== undefined && p.chargeable_weight !== null ? p.chargeable_weight : '')
          }))
        }
      } catch (err) {
        console.warn('Failed to parse parcels from request:', err)
      }
    }

    const effectivePieces = Math.max(parsedParcels ? parsedParcels.length : 0, parseInt(rd.no_of_pieces) || 1)
    prevPiecesRef.current = String(effectivePieces)

    setForm(prev => ({
      ...prev,
      customer_id: custId,
      customer_name: custName,
      customer_type: custType,
      sender_name: rd.sender_name || '',
      sender_company: rd.sender_company || '',
      sender_email: rd.sender_email || '',
      sender_phone: '', // Phone 1 will be entered by admin on pushing
      sender_phone_2: rd.sender_phone || rd.sender_phone_2 || '', // Customer booking shipping phone taken as Phone 2
      sender_address: rd.sender_address || '',
      sender_address_2: rd.sender_address_2 || '',
      sender_city: rd.sender_city || '',
      sender_pincode: rd.sender_pincode || '',
      sender_state: rd.sender_state || '',
      sender_country: (getFullCountryName(rd.sender_country) || 'INDIA').toUpperCase(),
      sender_gstin_type: normalizeDocType(rd.sender_gstin_type, true),
      sender_gstin_no: rd.sender_gstin_no || '',
      receiver_name: rd.receiver_name || '',
      receiver_company: rd.receiver_company || '',
      receiver_email: rd.receiver_email || '',
      receiver_phone: rd.receiver_phone || '',
      receiver_phone_2: rd.receiver_phone_2 || '',
      receiver_address: rd.receiver_address || '',
      receiver_address_2: rd.receiver_address_2 || '',
      receiver_city: rd.receiver_city || '',
      receiver_pincode: rd.receiver_pincode || '',
      receiver_state: rd.receiver_state || '',
      receiver_country: (getFullCountryName(rd.receiver_country) || '').toUpperCase(),
      receiver_gstin_type: normalizeDocType(rd.receiver_gstin_type, false),
      receiver_gstin_no: rd.receiver_gstin_no || '',
      package_type: rd.package_type || 'parcel',
      weight: String(rd.weight || ''),
      length: String(rd.length || ''),
      breadth: String(rd.breadth || rd.width || ''),
      height: String(rd.height || ''),
      no_of_pieces: String(effectivePieces),
      content_description: rd.content_description || '',
      declared_value: String(rd.declared_value || ''),
      remarks: rd.remarks || '',
      payment_mode: rd.payment_mode || 'prepaid',
      order_reference: rd.order_reference || '',
      invoice_type: rd.invoice_type || 'INVOICE',
      invoice_currency: rd.invoice_currency || 'INR',
      terms_of_trade: rd.terms_of_trade || 'CIF',
      invoice_note: rd.invoice_note || '',
      hs_code: rd.hs_code || '',
      export_reason: rd.export_reason || '',
      tracking_number: rd.request_awb || '',
      request_awb: rd.request_awb || '',
      from_request: rd.id || fromRequestId
    }))

    if (parsedParcels && parsedParcels.length > 0) {
      setParcels(parsedParcels)
    }

    // Parse and populate invoice items from request data
    if (rd.invoice_items) {
      try {
        let items = rd.invoice_items
        if (typeof items === 'string') {
          try { items = JSON.parse(items) } catch (e) {}
        }
        if (typeof items === 'string') {
          try { items = JSON.parse(items) } catch (e) {}
        }
        if (Array.isArray(items) && items.length > 0) {
          setInvoiceItems(items)
        }
      } catch (err) {
        console.warn('Failed to parse invoice_items from request:', err)
      }
    }

    setTimeout(() => {
      isPopulatingFromRequestRef.current = false
    }, 150)
  }, [fromRequestId, location.state, fetchedRequestData])

  // Safe parsing helper functions
  const safeArr = (val) => {
    if (Array.isArray(val)) return val
    if (typeof val === 'string' && val.trim() !== '') {
      try {
        const p = JSON.parse(val)
        if (Array.isArray(p)) return p
      } catch {}
    }
    return []
  }
  const safeNullableArr = (val) => {
    if (val === null || val === undefined) return null
    if (Array.isArray(val)) return val
    if (typeof val === 'string' && val.trim() !== '') {
      try {
        const p = JSON.parse(val)
        if (Array.isArray(p)) return p
      } catch {}
    }
    return null
  }

  // Get selected vendor's configured codes
  const selectedVendor = activeVendors.find(v => String(v.id) === String(form.vendor_config_id))
  const isPacificVendor = selectedVendor?.name?.toLowerCase().includes('pacific') || selectedVendor?.vendor_code?.toLowerCase()?.includes('pacific')
  const vendorServices = safeArr(selectedVendor?.available_services)
  const vendorVendorCodes = safeArr(selectedVendor?.available_vendor_codes)
  const vendorProductCodes = safeArr(selectedVendor?.available_product_codes)
  const vendorRequiredFields = safeNullableArr(selectedVendor?.required_fields)
  const vendorProductRestrictions = safeNullableArr(selectedVendor?.product_code_restrictions)

  const vendorCode = selectedVendor?.vendor_code || (isPacificVendor ? 'pacific' : (selectedVendor?.name?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pacific'))
  const destCountry = (form.receiver_country || '').trim()

  const [selectedDestinationVariant, setSelectedDestinationVariant] = useState(form.destination_variant || '')

  const usesWorkbookVariants = isPacificVendor && /^(KE|KENYA|TZ|TANZANIA|ZM|ZAMBIA|MY|MALAYSIA)$/i.test(destCountry)
  const isMalaysiaWorkbook = usesWorkbookVariants && /^(MY|MALAYSIA)$/i.test(destCountry)
  const servicesDestination = usesWorkbookVariants ? '' : selectedDestinationVariant
  const servicesPostcode = isMalaysiaWorkbook ? (form.receiver_pincode || '').trim() : ''

  // Fetch destination country services for this vendor from Rates API
  const { data: countryServicesData } = useQuery({
    queryKey: ['rates-country-services', vendorCode, destCountry, servicesDestination, servicesPostcode],
    queryFn: () => getVendorServices(vendorCode, destCountry, servicesDestination, servicesPostcode),
    enabled: Boolean(form.vendor_config_id && destCountry && isRatesApiEnabled),
    staleTime: 60 * 1000
  })

  // Extract destination variants / bracket data from rate sheet (e.g. Kenya vs Kenya(Duty Paid), Tanzania variants)
  const destinationVariants = useMemo(() => {
    if (countryServicesData?.ok && Array.isArray(countryServicesData.destination_variants)) {
      return countryServicesData.destination_variants
    }
    return []
  }, [countryServicesData])

  const workbookVariant = usesWorkbookVariants
    ? destinationVariants.find(v => v.destination.toUpperCase() === selectedDestinationVariant.toUpperCase())
    : null

  // Automatically sync selectedDestinationVariant with available variants
  useEffect(() => {
    if (usesWorkbookVariants) {
      if (!countryServicesData?.ok) return
      const previous = selectedDestinationVariant || form.destination_variant || ''
      const next = destinationVariants.find(v => v.destination.toUpperCase() === previous.toUpperCase())
        || destinationVariants.find(v => v.label === 'Standard')
        || destinationVariants[0]
      if (next && next.destination !== selectedDestinationVariant) {
        handleVariantChange(next.destination)
      } else if (!next && previous) {
        handleVariantChange('')
      }
      return
    }
    if (destinationVariants.length > 0) {
      const matchExisting = destinationVariants.find(v => v.destination === form.destination_variant || v.destination === selectedDestinationVariant)
      if (matchExisting) {
        if (selectedDestinationVariant !== matchExisting.destination) {
          setSelectedDestinationVariant(matchExisting.destination)
        }
      } else {
        const std = destinationVariants.find(v => v.label === 'Standard') || destinationVariants[0]
        setSelectedDestinationVariant(std.destination)
        updateForm('destination_variant', std.destination)
      }
    } else {
      setSelectedDestinationVariant('')
      if (form.destination_variant) {
        updateForm('destination_variant', '')
      }
    }
  }, [destCountry, destinationVariants, usesWorkbookVariants, countryServicesData?.ok])

  const handleVariantChange = (newDest) => {
    setSelectedDestinationVariant(newDest)
    updateForm('destination_variant', newDest)
    const matchingVariant = destinationVariants.find(v => v.destination === newDest)
    if (matchingVariant?.is_duty_paid) {
      updateForm('duty_paid', 'Yes')
    } else if (matchingVariant || usesWorkbookVariants) {
      updateForm('duty_paid', '')
    }
    if (matchingVariant?.services?.length > 0) {
      updateForm('service_code', matchingVariant.services[0])
    }
  }

  // Services dropdown strictly filtered to vendor's available services for that destination country and variant
  const countryFilteredServices = useMemo(() => {
    if (isRatesApiEnabled && destCountry) {
      if (countryServicesData?.ok) {
        const apiServices = Array.isArray(countryServicesData.services) ? countryServicesData.services : []
        if (apiServices.length > 0) {
          // Map API services and enrich with vendor service labels + duty_paid
          const mapped = apiServices.map(s => {
            const matching = vendorServices.find(vs => vs.code?.toUpperCase() === s.service_code?.toUpperCase())
            return {
              code: s.service_code,
              label: matching?.label || s.service_name || s.service_code,
              rate_type: s.rate_type,
              duty_paid: s.duty_paid || ''
            }
          })
          // If a destination variant is selected and has specific services, prioritize those
          const activeVariant = destinationVariants.find(v => v.destination === selectedDestinationVariant)
          let prioritized = mapped
          if (activeVariant?.services?.length > 0) {
            const variantSvcs = mapped.filter(s => activeVariant.services.includes(s.code))
            if (variantSvcs.length > 0) {
              prioritized = variantSvcs
            }
          }
          if (usesWorkbookVariants) return prioritized
          // Merge in any vendor services not already in the API result
          const apiCodes = new Set(prioritized.map(s => s.code?.toUpperCase()))
          const extraVendor = vendorServices.filter(vs => !apiCodes.has(vs.code?.toUpperCase()))
          return [...prioritized, ...extraVendor]
        }
        // API returned ok but no services for this country — fallback to vendor services
        return vendorServices
      }
    }
    return vendorServices
  }, [isRatesApiEnabled, destCountry, countryServicesData, vendorServices, selectedDestinationVariant, destinationVariants, usesWorkbookVariants])

  // Sync selected service_code when country or filtered services change
  useEffect(() => {
    if (!form.vendor_config_id || customServiceMode) return
    if (!destCountry) return

    if (countryFilteredServices.length > 0) {
      const exists = countryFilteredServices.some(s => s.code?.toUpperCase() === form.service_code?.toUpperCase())
      if (!exists) {
        updateForm('service_code', countryFilteredServices[0].code)
      }
    } else if (countryFilteredServices.length === 0 && countryServicesData?.ok) {
      if (form.service_code !== '') {
        updateForm('service_code', '')
      }
    }
  }, [countryFilteredServices, form.vendor_config_id, customServiceMode, destCountry, countryServicesData?.ok])

  const vendorRequiresField = (fieldKey) => {
    if (!form.vendor_config_id) return true
    if (!vendorRequiredFields || !Array.isArray(vendorRequiredFields)) return true
    return vendorRequiredFields.includes(fieldKey)
  }

  const filteredProductCodes = (() => {
    if (!vendorProductRestrictions || !Array.isArray(vendorProductRestrictions) || vendorProductRestrictions.length === 0) {
      return vendorProductCodes
    }
    const destCountry = (form.receiver_country || '').toUpperCase().trim()
    const shipWeight = parseFloat(form.weight) || 0
    const pkgType = (form.package_type || '').toUpperCase().trim()

    return vendorProductRestrictions.map(rule => {
      let eligible = true
      let reason = ''

      if (rule.countries && Array.isArray(rule.countries) && !rule.countries.includes('*')) {
        const countryCodes = rule.countries.map(c => c.toUpperCase().trim())
        if (destCountry && !countryCodes.includes(destCountry)) {
          eligible = false
          reason = `Not available for ${destCountry}`
        }
      }

      if (eligible && rule.min_weight !== undefined && shipWeight > 0 && shipWeight < rule.min_weight) {
        eligible = false
        reason = `Min weight: ${rule.min_weight} kg`
      }
      if (eligible && rule.max_weight !== undefined && shipWeight > 0 && shipWeight > rule.max_weight) {
        eligible = false
        reason = `Max weight: ${rule.max_weight} kg`
      }

      if (eligible && rule.package_types && Array.isArray(rule.package_types) && rule.package_types.length > 0) {
        const allowedTypes = rule.package_types.map(t => t.toUpperCase().trim())
        if (pkgType && !allowedTypes.includes(pkgType)) {
          eligible = false
          reason = `Only for: ${rule.package_types.join(', ')}`
        }
      }

      return {
        code: rule.code,
        label: rule.label || rule.code,
        eligible,
        reason
      }
    })
  })()

  // ── Take Rate from Live Rates API ──
  // By default false: uses default rate calculation, only calculates from API when checked and vendor selected
  const [takeRateFromSheet, setTakeRateFromSheet] = useState(false)
  const [rateQuote, setRateQuote] = useState(null)
  const [liveWeightOverride, setLiveWeightOverride] = useState('')
  const usesLiveRate = isRatesApiEnabled && takeRateFromSheet
  const parcelRateWeight = parcels.reduce((sum, parcel) => {
    const length = Number(parcel.length) || 0
    const breadth = Number(parcel.breadth || parcel.width) || 0
    const height = Number(parcel.height) || 0
    const volumeWeight = length > 0 && breadth > 0 && height > 0
      ? length * breadth * height / 5000
      : Number(parcel.volumetric_weight) || 0
    return sum + Math.max(Number(parcel.weight) || 0, volumeWeight)
  }, 0)
  const liveQuoteWeight = Number(liveWeightOverride) || Number(parcelRateWeight.toFixed(9))
    || Math.max(Number(form.weight) || 0, Number(form.volumetric_weight) || 0)
  const quoteDestination = usesWorkbookVariants
    ? workbookVariant?.destination || ''
    : selectedDestinationVariant || form.destination_variant || ''
  const quoteInput = {
    vendor_code: vendorCode,
    country: destCountry,
    destination: quoteDestination,
    destination_variant: quoteDestination,
    service_code: form.service_code || '',
    weight: liveQuoteWeight,
    postcode: form.receiver_pincode || '',
    state: form.receiver_state || '',
    town_city: form.receiver_city || ''
  }
  const quoteKey = JSON.stringify([form.vendor_config_id, quoteInput])
  const rateSheetResult = usesLiveRate && rateQuote?.key === quoteKey ? rateQuote.result : null
  const billShippingCharge = usesLiveRate ? rateSheetResult?.vendor_rate ?? '' : form.shipping_charge
  const billRatePerKg = usesLiveRate ? rateSheetResult?.rate_per_kg ?? '' : form.rate_per_kg
  const finalShippingCharge = usesLiveRate && !rateSheetResult
    ? ''
    : ((parseFloat(billShippingCharge) || 0) + (parseFloat(extraCharge) || 0)).toFixed(2)
  const waitingForWorkbookOption = usesWorkbookVariants &&
    (!countryServicesData?.ok || (destinationVariants.length > 0 && !workbookVariant))
  const [apiRateError, setApiRateError] = useState(null)
  const [rateSheetLoading, setRateSheetLoading] = useState(false)
  const [showCalculationBreakdown, setShowCalculationBreakdown] = useState(false)
  const rateRequest = useRef(0)

  useEffect(() => {
    if (!isRatesApiEnabled) {
      rateRequest.current += 1
      setTakeRateFromSheet(false)
      setRateSheetLoading(false)
      setRateQuote(null)
      setLiveWeightOverride('')
      setApiRateError(null)
    }
  }, [isRatesApiEnabled])

  // Fetch rate from live Rates API helper
  const fetchRateFromSheet = async (showToast = false) => {
    if (!isRatesApiEnabled) {
      if (showToast) {
        toast.error('Rates API calculation is disabled in Settings')
      }
      return
    }

    if (!form.vendor_config_id) {
      if (showToast) {
        toast.error('Please select a Vendor first to calculate rate from Rates API')
      }
      return
    }

    if (waitingForWorkbookOption) {
      if (showToast) toast.error('Rate sheet destination options are unavailable. Check the destination and try again.')
      return
    }

    if (!destCountry || liveQuoteWeight <= 0) {
      if (showToast) {
        if (!destCountry) toast.error('Please enter receiver country')
        else if (liveQuoteWeight <= 0) toast.error('Please enter shipment weight')
      }
      return
    }

    const requestId = ++rateRequest.current
    setRateSheetLoading(true)
    setRateQuote(null)
    setApiRateError(null)
    try {
      const res = await calculateVendorRate(quoteInput)
      if (requestId !== rateRequest.current) return
      if (res && res.success && res.vendor_rate !== undefined) {
        setRateQuote({ key: quoteKey, result: res })
        setApiRateError(null)
        if (showToast) {
          const profitNotice = res.profit_margin_amount > 0 ? ` (+₹${res.profit_margin_amount} profit added)` : ''
          toast.success(`${selectedVendor?.name || vendorCode.toUpperCase()} Rate: ₹${res.vendor_rate}${profitNotice}${res.transit_time ? ` (${res.transit_time})` : ''}`)
        }
      } else {
        const errMsg = res?.message || res?.error || 'Rate could not be calculated via Rates API'
        setApiRateError(errMsg)
        if (showToast) {
          toast.error(`${errMsg}. Turn off live rates to enter a manual charge.`)
        }
      }
    } catch (err) {
      if (requestId !== rateRequest.current) return
      const errMsg = err.response?.data?.message || err.response?.data?.error || err.message || 'Failed to fetch rate from Rates API'
      setApiRateError(errMsg)
      if (showToast) {
        toast.error(`${errMsg}. Turn off live rates to enter a manual charge.`)
      }
    } finally {
      if (requestId === rateRequest.current) setRateSheetLoading(false)
    }
  }

  // Auto-fetch rate from rate sheet when enabled and relevant fields change (once vendor is selected)
  useEffect(() => {
    rateRequest.current += 1
    setRateQuote(null)
    setApiRateError(null)
    setRateSheetLoading(false)
    if (!usesLiveRate || !form.vendor_config_id || !destCountry || liveQuoteWeight <= 0 || waitingForWorkbookOption) return
    const timer = setTimeout(() => fetchRateFromSheet(false), 400)
    return () => clearTimeout(timer)
  }, [usesLiveRate, quoteKey, waitingForWorkbookOption])

  // Dedicated handler for changing number of pieces/boxes
  const handlePiecesChange = (val) => {
    if (val === '') {
      setForm(prev => ({ ...prev, no_of_pieces: '' }))
      return
    }
    const num = parseInt(val)
    if (isNaN(num)) return
    const newCount = Math.max(1, num)

    setForm(prev => ({ ...prev, no_of_pieces: String(newCount) }))

    setParcels(prev => {
      const next = [...prev]
      if (next.length < newCount) {
        for (let i = next.length; i < newCount; i++) {
          next.push({
            parcel_no: i + 1,
            box_no: String(i + 1),
            weight: '',
            length: '',
            breadth: '',
            height: '',
            volumetric_weight: '',
            chargeable_weight: ''
          })
        }
      } else if (next.length > newCount) {
        return next.slice(0, newCount)
      }
      return next
    })

    setInvoiceItems(prev => prev.map(item => {
      const bNum = parseInt(item.box_no) || 1
      if (bNum > newCount) {
        return { ...item, box_no: String(newCount) }
      }
      return item
    }))
  }

  // Auto-sync parcels count with no_of_pieces if changed
  useEffect(() => {
    if (isPopulatingFromRequestRef.current) return
    if (!form.no_of_pieces) return
    const count = Math.max(1, parseInt(form.no_of_pieces) || 1)
    if (prevPiecesRef.current === form.no_of_pieces && parcels.length >= count) return
    prevPiecesRef.current = form.no_of_pieces

    setParcels(prev => {
      if (prev.length === count) return prev
      const next = [...prev]
      if (next.length < count) {
        for (let i = next.length; i < count; i++) {
          next.push({
            parcel_no: i + 1,
            box_no: String(i + 1),
            weight: '',
            length: '',
            breadth: '',
            height: '',
            volumetric_weight: '',
            chargeable_weight: ''
          })
        }
        return next
      } else if (next.length > count) {
        return next.slice(0, count)
      }
      return prev
    })

    setInvoiceItems(prev => prev.map(item => {
      const bNum = parseInt(item.box_no) || 1
      if (bNum > count) {
        return { ...item, box_no: String(count) }
      }
      return item
    }))
  }, [form.no_of_pieces])

  const addParcel = () => {
    setParcels(prev => {
      const nextCount = prev.length + 1
      const updated = [
        ...prev,
        {
          parcel_no: nextCount,
          box_no: String(nextCount),
          weight: '',
          length: '',
          breadth: '',
          height: '',
          volumetric_weight: '',
          chargeable_weight: ''
        }
      ]
      setForm(f => ({ ...f, no_of_pieces: String(nextCount) }))
      return updated
    })
    toast.success('Box added')
  }

  const removeParcel = (index) => {
    setParcels(prev => {
      if (prev.length <= 1) {
        toast.error('At least 1 box is required')
        return prev
      }
      const filtered = prev.filter((_, i) => i !== index)
      const reindexed = filtered.map((p, i) => ({
        ...p,
        parcel_no: i + 1,
        box_no: String(i + 1)
      }))
      const newCount = reindexed.length
      setForm(f => ({ ...f, no_of_pieces: String(newCount) }))
      setInvoiceItems(items => items.map(item => {
        const bNum = parseInt(item.box_no) || 1
        if (bNum > newCount) {
          return { ...item, box_no: String(newCount) }
        }
        return item
      }))
      toast.success(`Box ${index + 1} removed`)
      return reindexed
    })
  }

  const updateParcel = (index, field, value) => {
    setParcels(prev => {
      const updated = [...prev]
      const item = { ...updated[index], [field]: value }

      const l = parseFloat(field === 'length' ? value : item.length) || 0
      const b = parseFloat(field === 'breadth' ? value : item.breadth) || 0
      const h = parseFloat(field === 'height' ? value : item.height) || 0
      const act = parseFloat(field === 'weight' ? value : item.weight) || 0

      let vol = 0
      if (l > 0 && b > 0 && h > 0) {
        vol = Math.round(((l * b * h) / 5000) * 100) / 100
      }
      // Round up ONLY chargeable weight (ceil max of actual & vol)
      const maxWeight = Math.max(act, vol)
      const chg = maxWeight > 0 ? Math.ceil(maxWeight) : 0

      item.volumetric_weight = vol > 0 ? vol.toFixed(2) : ''
      item.chargeable_weight = chg > 0 ? chg.toFixed(2) : ''
      updated[index] = item
      return updated
    })
  }

  // Calculate totals from parcels array (exact actual and vol weight, rounded chargeable)
  const totalParcelActual = Math.round(parcels.reduce((sum, p) => sum + (parseFloat(p.weight) || 0), 0) * 1000) / 1000
  const totalParcelVol = Math.round(parcels.reduce((sum, p) => sum + (parseFloat(p.volumetric_weight) || 0), 0) * 100) / 100
  const totalParcelChg = parcels.reduce((sum, p) => sum + (parseFloat(p.chargeable_weight) || Math.ceil(Math.max(parseFloat(p.weight) || 0, parseFloat(p.volumetric_weight) || 0))), 0)

  // Keep main form summary fields synced with per-parcel totals and recalculate shipping charges if rate_per_kg is set
  useEffect(() => {
    const isSkipBilling = skipBillingRecalcRef.current
    if (isSkipBilling) {
      skipBillingRecalcRef.current = false
    }

    // Never auto-recalculate shipping charge when editing an existing draft/booking
    const shouldRecalcShipping = !editId && !isSkipBilling

    if (parcels.length > 1) {
      setForm(prev => {
        const chgWt = totalParcelChg > 0 ? String(totalParcelChg) : ''
        const rate = parseFloat(prev.rate_per_kg) || 0
        const chgNum = parseFloat(chgWt) || (totalParcelActual > 0 ? Math.ceil(totalParcelActual) : 0)
        const updatedShipping = (shouldRecalcShipping && rate > 0 && chgNum > 0)
          ? (rate * chgNum).toFixed(2)
          : prev.shipping_charge

        return {
          ...prev,
          weight: totalParcelActual > 0 ? String(totalParcelActual) : prev.weight,
          volumetric_weight: totalParcelVol > 0 ? String(totalParcelVol) : prev.volumetric_weight,
          chargeable_weight: chgWt || prev.chargeable_weight,
          shipping_charge: updatedShipping
        }
      })
    } else if (parcels.length === 1) {
      const p0 = parcels[0]
      const l = parseFloat(p0?.length) || 0
      const b = parseFloat(p0?.breadth || p0?.width) || 0
      const h = parseFloat(p0?.height) || 0
      const act = parseFloat(p0?.weight) || 0

      let vol = 0
      if (l > 0 && b > 0 && h > 0) {
        vol = Math.round(((l * b * h) / 5000) * 100) / 100
      }
      const maxWeight = Math.max(act, vol)
      const chg = maxWeight > 0 ? Math.ceil(maxWeight) : 0

      setForm(prev => {
        const rate = parseFloat(prev.rate_per_kg) || 0
        const chgNum = chg > 0 ? chg : (act > 0 ? Math.ceil(act) : 0)
        const updatedShipping = (shouldRecalcShipping && rate > 0 && chgNum > 0)
          ? (rate * chgNum).toFixed(2)
          : prev.shipping_charge

        return {
          ...prev,
          weight: p0?.weight !== undefined && p0?.weight !== '' ? String(p0.weight) : prev.weight,
          length: p0?.length !== undefined && p0?.length !== '' ? String(p0.length) : prev.length,
          breadth: (p0?.breadth || p0?.width) !== undefined && (p0?.breadth || p0?.width) !== '' ? String(p0.breadth || p0.width) : prev.breadth,
          height: p0?.height !== undefined && p0?.height !== '' ? String(p0.height) : prev.height,
          volumetric_weight: vol > 0 ? String(vol) : (p0?.volumetric_weight || prev.volumetric_weight),
          chargeable_weight: chg > 0 ? String(chg) : (p0?.chargeable_weight || prev.chargeable_weight),
          shipping_charge: updatedShipping
        }
      })
    }
  }, [parcels, form.rate_per_kg, editId])

  // Auto-sync final chargeable weight from computed chargeable weight
  useEffect(() => {
    if (!editId && form.chargeable_weight) {
      setFinalChargeableWeight(form.chargeable_weight)
    }
  }, [form.chargeable_weight, editId])

  // Sync total_amount and declared_value with invoice total
  useEffect(() => {
    if (invoiceTotalAmount > 0) {
      setForm(prev => ({
        ...prev,
        total_amount: String(invoiceTotalAmount.toFixed(2)),
        declared_value: String(invoiceTotalAmount.toFixed(2))
      }))
    }
  }, [invoiceTotalAmount])

  const NO_AUTO_UPPERCASE_FIELDS = [
    'sender_email',
    'receiver_email',
    'buyer_email',
    'vendor_config_id',
    'sender_gstin_type',
    'receiver_gstin_type',
    'package_type',
    'payment_mode',
    'invoice_type',
    'invoice_currency',
    'terms_of_trade'
  ]

  const updateForm = (field, value) => {
    let val = value
    if (typeof val === 'string' && !NO_AUTO_UPPERCASE_FIELDS.includes(field) && !field.toLowerCase().includes('email')) {
      val = val.toUpperCase()
    }
    setForm(prev => ({ ...prev, [field]: val }))

    // If updating content description directly and there's 1 invoice item, keep it in sync
    if (field === 'content_description') {
      setInvoiceItems(prev => {
        if (Array.isArray(prev) && prev.length === 1) {
          return [{ ...prev[0], description: val }]
        }
        return prev
      })
    }
  }

  // Build the common payload used by both save and push
  const buildPayload = () => {
    if (usesLiveRate && !rateSheetResult) {
      throw new Error('Get a live quote for the current shipment or turn off live rates to enter a manual charge.')
    }
    const decVal = parseFloat(form.declared_value) || invoiceTotalAmount || 0
    const shipCharge = parseFloat(billShippingCharge) || 0
    const extraChargeVal = parseFloat(extraCharge) || 0
    const totAmount = parseFloat((shipCharge + extraChargeVal).toFixed(2))

    const derivedContent = (invoiceItems || []).map(i => (i.description || '').trim()).filter(Boolean).join(', ')
    const cleanContent = (form.content_description || '').trim()
    const isGeneric = !cleanContent || ['general goods', 'items / goods inside', 'goods', 'sample', 'gift'].includes(cleanContent.toLowerCase())
    const isPrefixOfDerived = derivedContent && cleanContent && derivedContent.toLowerCase().startsWith(cleanContent.toLowerCase()) && derivedContent.length > cleanContent.length
    const resolvedContent = (derivedContent && (isGeneric || isPrefixOfDerived || !cleanContent)) ? derivedContent : (cleanContent || derivedContent || '')

    return {
    id: editId ? parseInt(editId) : undefined,
    sender_name: form.sender_name || form.sender_company,
    sender_company: form.sender_company,
    sender_email: form.sender_email,
    sender_phone: form.sender_phone,
    sender_phone_2: form.sender_phone_2 || '',
    sender_address: form.sender_address,
    sender_address_2: form.sender_address_2,
    sender_city: form.sender_city,
    sender_pincode: form.sender_pincode,
    sender_state: form.sender_state,
    sender_country: resolveCountryCode(form.sender_country) || 'IN',
    sender_gstin_type: form.sender_gstin_type,
    sender_gstin_no: form.sender_gstin_no,

    receiver_name: form.receiver_name || form.receiver_company,
    receiver_company: form.receiver_company,
    receiver_email: form.receiver_email,
    receiver_phone: form.receiver_phone,
    receiver_phone_2: form.receiver_phone_2 || '',
    receiver_address: form.receiver_address,
    receiver_address_2: form.receiver_address_2,
    receiver_city: form.receiver_city,
    receiver_pincode: form.receiver_pincode,
    receiver_state: form.receiver_state,
    receiver_country: resolveCountryCode(form.receiver_country),
    receiver_gstin_type: form.receiver_gstin_type,
    receiver_gstin_no: form.receiver_gstin_no,

    weight: (parcels.length > 1 && totalParcelActual > 0)
      ? String(totalParcelActual)
      : String(parcels[0]?.weight !== undefined && parcels[0]?.weight !== '' ? parcels[0].weight : (parseFloat(form.weight) || 0)),
    chargeable_weight: (parcels.length > 1 && totalParcelChg > 0)
      ? totalParcelChg
      : (parcels[0]?.chargeable_weight ? Math.ceil(parseFloat(parcels[0].chargeable_weight)) : (parseFloat(form.chargeable_weight) ? Math.ceil(parseFloat(form.chargeable_weight)) : 0)),
    length: (parcels[0]?.length !== undefined && parcels[0]?.length !== '') ? parseFloat(parcels[0].length) : (parseFloat(form.length) || 0),
    breadth: ((parcels[0]?.breadth || parcels[0]?.width) !== undefined && (parcels[0]?.breadth || parcels[0]?.width) !== '') ? parseFloat(parcels[0].breadth || parcels[0].width) : (parseFloat(form.breadth) || 0),
    height: (parcels[0]?.height !== undefined && parcels[0]?.height !== '') ? parseFloat(parcels[0].height) : (parseFloat(form.height) || 0),
    no_of_pieces: Math.max(1, parseInt(form.no_of_pieces) || parcels.length || 1),
    content_description: resolvedContent,
    declared_value: decVal,
    package_type: form.package_type,
    payment_mode: form.payment_mode,
    rate_per_kg: parseFloat(billRatePerKg) || 0,
    shipping_charge: shipCharge,
    extra_charge: parseFloat(extraCharge) || 0,
    final_chargeable_weight: rateSheetResult?.chargeable_weight ?? (parseFloat(finalChargeableWeight) ? Math.ceil(parseFloat(finalChargeableWeight)) : (parcels.length > 1 && totalParcelChg > 0 ? totalParcelChg : (parseFloat(form.chargeable_weight) ? Math.ceil(parseFloat(form.chargeable_weight)) : 0))),
    total_amount: totAmount,
    order_reference: form.order_reference,
    remarks: form.remarks,

    vendor_config_id: form.vendor_config_id || null,
    vendor_code: form.vendor_code || '',
    service_code: form.service_code || '',
    product_code: form.product_code || '',
    cod_amount: parseFloat(form.cod_amount) || 0,

    // Invoice & export
    invoice_no: form.invoice_no,
    invoice_date: form.invoice_date,
    invoice_currency: form.invoice_currency,
    hs_code: form.hs_code,
    export_reason: form.export_reason || form.invoice_note || 'GIFT',
    terms_of_trade: form.terms_of_trade,
    invoice_type: form.invoice_type || 'INVOICE',
    invoice_note: form.invoice_note || form.export_reason || 'GIFT',
    parcels: parcels.map((p, idx) => {
      const pWeight = (p.weight !== undefined && p.weight !== '') ? String(p.weight) : (parcels.length === 1 ? String(form.weight || '') : '')
      const pLength = (p.length !== undefined && p.length !== '') ? String(p.length) : (parcels.length === 1 ? String(form.length || '') : '')
      const pBreadth = (p.breadth !== undefined && p.breadth !== '') ? String(p.breadth) : (parcels.length === 1 ? String(form.breadth || '') : '')
      const pHeight = (p.height !== undefined && p.height !== '') ? String(p.height) : (parcels.length === 1 ? String(form.height || '') : '')

      const act = parseFloat(pWeight) || 0
      const l = parseFloat(pLength) || 0
      const b = parseFloat(pBreadth) || 0
      const h = parseFloat(pHeight) || 0
      const vol = (l > 0 && b > 0 && h > 0) ? Math.round(((l * b * h) / 5000) * 100) / 100 : 0
      const maxWeight = Math.max(act, vol)
      const chg = maxWeight > 0 ? Math.ceil(maxWeight) : 0

      return {
        parcel_no: idx + 1,
        box_no: p.box_no || String(idx + 1),
        weight: pWeight,
        length: pLength,
        breadth: pBreadth,
        width: pBreadth,
        height: pHeight,
        volumetric_weight: vol > 0 ? String(vol) : (p.volumetric_weight || ''),
        chargeable_weight: chg > 0 ? String(chg) : (p.chargeable_weight || '')
      }
    }),
    invoice_items: invoiceItems
      .filter(item => item.description || parseFloat(item.quantity) > 0 || parseFloat(item.amount) > 0)
      .map((item, idx) => ({
        ...item,
        description: item.description || (idx === 0 && invoiceItems.length === 1 ? resolvedContent : ''),
        unit_weight: (item.unit_weight !== undefined && item.unit_weight !== null && String(item.unit_weight).trim() !== '') ? String(item.unit_weight).trim() : '00'
      })),

    eawb_no: form.eawb_no,
    eawb_date: form.eawb_date,
    eawb_exp_date: form.eawb_exp_date,
    additional_discount: form.additional_discount,
    additional_freight: form.additional_freight,
    additional_insurance: form.additional_insurance,
    additional_other_charges: form.additional_other_charges,
    additional_specify_charges: form.additional_specify_charges,

    buyer_name: form.buyer_name,
    buyer_person_type: form.buyer_person_type,
    buyer_address1: form.buyer_address1,
    buyer_address2: form.buyer_address2,
    buyer_pincode: form.buyer_pincode,
    buyer_city: form.buyer_city,
    buyer_state: form.buyer_state,
    buyer_telephone: form.buyer_telephone,
    buyer_mobile: form.buyer_mobile,
    buyer_email: form.buyer_email,
    buyer_country_code: form.buyer_country_code,
    buyer_destination_code: form.buyer_destination_code,
    buyer_iec_no: form.buyer_iec_no,

    gst_invoice: form.gst_invoice,
    lut_igst: form.lut_igst,
    total_igst: form.total_igst,
    bank_ad_code: form.bank_ad_code,
    bank_account: form.bank_account,
    bank_ifsc: form.bank_ifsc,
    lut_number: form.lut_number,
    exchange_rate: form.exchange_rate,
    manifest_firm: form.manifest_firm,
    manifest_nfei: form.manifest_nfei,
    pay_of_igst: form.pay_of_igst,
    manifest_ecommerce: form.manifest_ecommerce,
    meis_scheme: form.meis_scheme,
    manifest_format: form.manifest_format,
    manifest_iec_no: form.manifest_iec_no,
    lut_issue_date: form.lut_issue_date,
    lut_till_date: form.lut_till_date,

    company_code: form.company_code,
    is_commercial: form.is_commercial,
    csb_type: form.csb_type,
    otp: form.otp,
    lsp_type: form.lsp_type,
    required_performa: form.required_performa,
    required_label: form.required_label,

    customer_id: form.customer_id ? parseInt(form.customer_id) : null,
    customer_name: form.customer_type === 'walkin' ? 'Walk-in Customer' : (form.customer_name || form.sender_name || 'Walk-in Customer'),
    customer_type: form.customer_type || (form.customer_id ? 'registered' : 'walkin'),
    from_request: fromRequestId || form.from_request || undefined,
    request_awb: requestAwb || form.request_awb || form.tracking_number || undefined,
    tracking_number: form.tracking_number || requestAwb || undefined,

    // KYC Document fields
    kyc_file_url: form.kyc_file_url || '',
    kyc_doc_name: form.kyc_doc_name || '',
    kyc_file_url_2: form.kyc_file_url_2 || '',
    kyc_doc_name_2: form.kyc_doc_name_2 || '',
    kyc_details: form.kyc_details || null,

    // Destination variant & duty paid
    destination_variant: usesWorkbookVariants ? quoteDestination : form.destination_variant || '',
    duty_paid: rateSheetResult ? rateSheetResult.duty_paid || '' : form.duty_paid || '',
    is_remote: rateSheetResult?.is_remote ?? (form.is_remote || 0),
    remote_status: rateSheetResult?.remote_status ?? (form.remote_status || 'NONE')
  }

  // DEBUG: Log request linking values
  console.log('[buildPayload] ====== REQUEST LINKING DEBUG ======')
  console.log('[buildPayload] fromRequestId (from URL):', fromRequestId)
  console.log('[buildPayload] requestAwb (from URL):', requestAwb)
  console.log('[buildPayload] form.from_request:', form.from_request)
  console.log('[buildPayload] form.request_awb:', form.request_awb)
  console.log('[buildPayload] form.tracking_number:', form.tracking_number)
  console.log('[buildPayload] FINAL payload.from_request:', payload.from_request)
  console.log('[buildPayload] FINAL payload.request_awb:', payload.request_awb)

  return payload
  }

  const validateForm = () => {
    if (!form.sender_name && !form.sender_company) {
      toast.error('Sender Name or Company is required')
      return false
    }
    if (!form.sender_phone) {
      toast.error('Sender Phone is required')
      return false
    }
    if (!form.receiver_name && !form.receiver_company) {
      toast.error('Receiver Name or Company is required')
      return false
    }
    if (!form.receiver_phone) {
      toast.error('Receiver Phone is required')
      return false
    }
    if (!form.receiver_address) {
      toast.error('Receiver Address Line 1 is required')
      return false
    }
    if (!form.receiver_city) {
      toast.error('Receiver City is required')
      return false
    }
    if (!form.receiver_country) {
      toast.error('Receiver Country is required')
      return false
    }
    if (!form.weight || parseFloat(form.weight) <= 0) {
      toast.error('Please enter the shipment weight')
      return false
    }
    if (form.sender_gstin_type && /aadhaar|aadhar/i.test(form.sender_gstin_type)) {
      const cleanAadhaar = (form.sender_gstin_no || '').replace(/\D/g, '')
      if (cleanAadhaar.length !== 12) {
        toast.error('Aadhaar number must be exactly 12 digits')
        return false
      }
    }
    if (form.receiver_gstin_type && /aadhaar|aadhar/i.test(form.receiver_gstin_type)) {
      const cleanAadhaar = (form.receiver_gstin_no || '').replace(/\D/g, '')
      if (cleanAadhaar.length !== 12) {
        toast.error('Receiver Aadhaar number must be exactly 12 digits')
        return false
      }
    }
    return true
  }

  // Smart Back Handler
  const handleBack = () => {
    if (location.state?.fromDetail && editId) {
      navigate(`/bookings/${editId}`)
    } else if (editId) {
      navigate(`/bookings/${editId}`)
    } else if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate('/bookings')
    }
  }

  // SAVE BOOKING — draft, no vendor API push
  const handleSaveBooking = async () => {
    if (!validateForm()) return

    setSavingDraft(true)
    try {
      const payload = buildPayload()
      console.log('[NewBookingPage] 💾 handleSaveBooking payload:', {
        from_request: payload.from_request,
        request_awb: payload.request_awb,
        tracking_number: payload.tracking_number,
        customer_id: payload.customer_id,
        customer_name: payload.customer_name,
        shipping_charge: payload.shipping_charge
      })
      const result = await saveBookingMutation.mutateAsync(payload)
      console.log('[NewBookingPage] 💾 handleSaveBooking result:', result)
      const awb = result?.awb_number || result?.booking?.tracking_number || 'N/A'
      const savedId = result?.booking?.id || editId
      toast.success(editId ? `Booking updated! AWB: ${awb}` : `Booking saved as draft! AWB: ${awb}`)
      // If booked from a customer request, explicitly ensure the request status is marked confirmed
      const reqIdToConfirm = payload.from_request || form.from_request || fromRequestId
      if (reqIdToConfirm) {
        try {
          console.log('[NewBookingPage] 🔄 Sending explicit PATCH /booking-requests/' + reqIdToConfirm + '/status to confirmed')
          await api.patch(`/booking-requests/${reqIdToConfirm}/status`, {
            status: 'confirmed',
            shipment_id: savedId,
            tracking_number: awb
          })
          console.log('[NewBookingPage] ✅ Explicit PATCH status confirmed SUCCESS for request:', reqIdToConfirm)
        } catch (reqStatusErr) {
          console.warn('[NewBookingPage] Explicit request status patch notice:', reqStatusErr.message)
        }
      }

      // Persist last-used invoice unit_type for next booking
      try {
        const lastUnit = invoiceItems.find(it => it.unit_type)?.unit_type
        if (lastUnit) localStorage.setItem('lastInvoiceUnitType', lastUnit)
      } catch {}
      navigate(savedId ? `/bookings/${savedId}` : '/bookings')
    } catch (err) {
      console.error('[NewBookingPage] ❌ handleSaveBooking error:', err)
      toast.error(err?.response?.data?.message || err.message || 'Failed to save booking')
    } finally {
      setSavingDraft(false)
    }
  }

  // SAVE BILLING CHARGES & CUSTOMER DETAILS (For locked/dispatched shipments)
  const handleSaveBillingLocked = async () => {
    const finalChg = parseFloat(finalChargeableWeight) || parseFloat(form.chargeable_weight) || parseFloat(form.weight) || 0
    const rate = parseFloat(form.rate_per_kg) || 0
    const ship = parseFloat(form.shipping_charge) || 0
    const extra = parseFloat(extraCharge) || 0
    const total = parseFloat((ship + extra).toFixed(2))

    const derivedContent = (invoiceItems || []).map(i => (i.description || '').trim()).filter(Boolean).join(', ')
    const cleanContent = (form.content_description || '').trim()
    const isGeneric = !cleanContent || ['general goods', 'items / goods inside', 'goods', 'sample', 'gift'].includes(cleanContent.toLowerCase())
    const isPrefixOfDerived = derivedContent && cleanContent && derivedContent.toLowerCase().startsWith(cleanContent.toLowerCase()) && derivedContent.length > cleanContent.length
    const effectiveContent = (derivedContent && (isGeneric || isPrefixOfDerived || !cleanContent)) ? derivedContent : (cleanContent || derivedContent || '')

    setSavingDraft(true)
    try {
      const validInvoiceItems = (invoiceItems || [])
        .filter(item => item.description || parseFloat(item.quantity) > 0 || parseFloat(item.amount) > 0)
        .map((item, idx) => ({
          ...item,
          description: item.description || (idx === 0 && (invoiceItems || []).length === 1 ? effectiveContent : ''),
          unit_weight: (item.unit_weight !== undefined && item.unit_weight !== null && String(item.unit_weight).trim() !== '') ? String(item.unit_weight).trim() : '00'
        }))

      await bookingsApi.updateBilling(editId, {
        final_chargeable_weight: finalChg,
        rate_per_kg: rate,
        shipping_charge: ship,
        extra_charge: extra,
        total_amount: total,
        content_description: effectiveContent,
        customer_id: form.customer_type === 'registered' ? (form.customer_id || null) : null,
        customer_name: form.customer_type === 'registered' ? (form.customer_name || 'Registered Customer') : 'Walk-in Customer',
        customer_type: form.customer_type || 'walkin',
        invoice_items: validInvoiceItems,
        parcels: form.parcels || parcels
      })
      toast.success('Shipment customer, billing & invoice items updated & synced!')
      navigate(editId ? `/bookings/${editId}` : '/bookings')
    } catch (err) {
      toast.error(err?.response?.data?.message || err.message || 'Failed to update details')
    } finally {
      setSavingDraft(false)
    }
  }

  // PUSH TO API — saves + pushes to vendor API in one step, locks the booking
  const handleSubmit = async (e) => {
    if (e) e.preventDefault()
    setPushError(null)
    if (!validateForm()) return

    if (!form.vendor_config_id) {
      const msg = 'Please select a Vendor API to push to'
      setPushError(msg)
      toast.error(msg)
      return
    }

    // Validate that content or invoice item is provided before pushing to Vendor API
    const derivedContent = (invoiceItems || []).map(i => i.description).filter(Boolean).join(', ')
    const hasContent = Boolean(
      (form.content_description && form.content_description.trim() && !['general goods', 'items / goods inside', 'goods'].includes(form.content_description.trim().toLowerCase())) ||
      derivedContent
    )
    const hasValidItem = (invoiceItems || []).some(i => (i.description && i.description.trim()) || (parseFloat(i.quantity) > 0))
    if (!hasContent && !hasValidItem) {
      const msg = 'Content description or invoice items are required to push to Vendor API'
      setPushError(msg)
      toast.error(msg)
      return
    }

    setSubmitting(true)
    try {
      const payload = buildPayload()
      console.log('[NewBookingPage] 🚀 handleSubmit (Push to API) payload linking info:', {
        from_request: payload.from_request,
        request_awb: payload.request_awb,
        tracking_number: payload.tracking_number,
        vendor_config_id: payload.vendor_config_id,
        vendor_code: payload.vendor_code
      })
      const result = await createBooking.mutateAsync(payload)
      console.log('[NewBookingPage] 🚀 handleSubmit createBooking result:', {
        success: result?.success,
        shipment_id: result?.booking?.id,
        tracking_number: result?.booking?.tracking_number,
        vendor_result: result?.vendor_result
      })

      const ourAwb = result?.booking?.tracking_number || 'N/A'
      const createdId = result?.booking?.id
      const vendorAwb = result?.vendor_result?.awbNumber || ''
      const vendorPushed = result?.vendor_result?.success
      const vendorErr = result?.vendor_result?.error || result?.vendor_result?.errorMessage

      // Persist last-used invoice unit_type for next booking
      try {
        const lastUnit = invoiceItems.find(it => it.unit_type)?.unit_type
        if (lastUnit) localStorage.setItem('lastInvoiceUnitType', lastUnit)
      } catch {}

      // If booked from a customer request, explicitly ensure the request status is marked confirmed
      if (payload.from_request) {
        try {
          console.log('[NewBookingPage] 🔄 Sending explicit PATCH /booking-requests/' + payload.from_request + '/status to confirmed')
          await api.patch(`/booking-requests/${payload.from_request}/status`, {
            status: 'confirmed',
            shipment_id: result?.booking?.id,
            tracking_number: ourAwb
          })
          console.log('[NewBookingPage] ✅ Explicit PATCH status confirmed SUCCESS for request:', payload.from_request)
        } catch (reqStatusErr) {
          console.warn('[NewBookingPage] Explicit request status patch notice:', reqStatusErr.message)
        }
      }

      // Navigate to the newly created shipment's detail page
      const detailPath = createdId ? `/bookings/${createdId}` : '/bookings'

      if (vendorPushed) {
        setPushError(null)
        toast.success(`Booking created & pushed! Our AWB: ${ourAwb} | Vendor AWB: ${vendorAwb}`)
        navigate(detailPath)
      } else if (form.vendor_config_id) {
        const errMsg = `Vendor API Push Failed: ${vendorErr || 'Validation or connection error'}. Shipment saved as AWB: ${ourAwb}`
        setPushError(errMsg)
        toast.error(errMsg, { duration: 10000 })
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } else {
        toast.success(`Booking created! Our AWB: ${ourAwb}`)
        navigate(detailPath)
      }
    } catch (err) {
      console.error('[NewBookingPage] ❌ handleSubmit error:', err)
      const errorMsg = err?.response?.data?.message || err?.response?.data?.error || err.message || 'Failed to create booking'
      setPushError(errorMsg)
      toast.error(errorMsg, { duration: 10000 })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="animate-fade-in w-full space-y-6 pb-8">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-surface p-5 rounded-2xl border border-border shadow-xs">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={handleBack}
            className="p-2 text-text-secondary hover:text-primary hover:bg-primary/5 rounded-xl transition-colors cursor-pointer"
            title="Go Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl sm:text-[22px] font-extrabold text-navy tracking-tight flex items-center gap-2 flex-wrap">
              {isLocked ? (
                <>
                  <span>View Booking (AWB: {editBookingData?.tracking_number || editId})</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold bg-amber-500/15 text-amber-800 border border-amber-500/30 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    <Lock className="w-3 h-3 text-amber-700" /> Locked / Dispatched
                  </span>
                </>
              ) : editId ? (
                `Edit Booking (AWB: ${editBookingData?.tracking_number || editId})`
              ) : (
                'Create New Booking'
              )}
            </h1>
            <p className="text-[12px] text-text-secondary mt-0.5">
              {isLocked
                ? 'This shipment was dispatched and pushed to the carrier API. All details are open in read-only mode for review.'
                : editId
                ? 'Update shipment details or select vendor API to dispatch'
                : 'Single-page docket creation with auto vendor API dispatch'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isLocked ? (
            <Link
              to={`/bookings/${editId}`}
              className="bg-navy hover:bg-navy-light text-white text-[12px] font-bold px-3.5 py-1.5 rounded-xl transition-colors inline-flex items-center gap-1.5 shadow-xs"
            >
              <Eye className="w-3.5 h-3.5" />
              Tracking & Documents
            </Link>
          ) : (
            <span className="bg-primary/10 text-primary border border-primary/20 text-[11px] font-bold px-3 py-1 rounded-full uppercase tracking-wider">
              Single Page Form
            </span>
          )}
        </div>
      </div>

      {/* ── Locked Shipment Notice Banner ── */}
      {isLocked && (
        <div className={`rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs ${
          allowPostPushEdit
            ? 'bg-emerald-500/10 border border-emerald-500/25'
            : 'bg-amber-500/10 border border-amber-500/25'
        }`}>
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
              allowPostPushEdit ? 'bg-emerald-500/20 text-emerald-700' : 'bg-amber-500/20 text-amber-700'
            }`}>
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-navy">
                {allowPostPushEdit ? 'Shipment is Locked (API Pushed) — Post-Push Billing Edit Mode' : 'Shipment is Locked (API Pushed)'}
              </h4>
              <p className="text-xs text-text-secondary mt-0.5">
                {allowPostPushEdit
                  ? 'Shipper, Consignee, and Package details are locked to protect carrier records. You can modify Final Chargeable Wt, Rate/Kg, Shipping Charge, Extra Charge, and Final Shipping below. Click "Save Billing Changes" to save and sync with remote AWBENTRY.'
                  : 'All inputs are disabled to protect dispatched carrier data. Admin can inspect all shipper, consignee, package, charges, and invoice details.'}
              </p>
            </div>
          </div>
          <span className={`text-xs font-extrabold uppercase px-3 py-1 text-white rounded-full tracking-wider shadow-xs self-start sm:self-center ${
            allowPostPushEdit ? 'bg-emerald-600' : 'bg-amber-500'
          }`}>
            {allowPostPushEdit ? 'Billing Editable' : 'Read-Only'}
          </span>
        </div>
      )}

      <form onSubmit={e => e.preventDefault()} className="space-y-5">
        {/* ── Push Error Banner ── */}
        {pushError && (
          <div className="p-4 bg-red-50 border-2 border-red-400 rounded-xl flex items-start justify-between gap-3 animate-fade-in">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 bg-red-100 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5">
                <Shield className="w-4 h-4 text-red-600" />
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-red-900">Vendor API Push Failed</h4>
                <p className="text-xs mt-1 font-medium text-red-700 leading-relaxed">{pushError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPushError(null)}
              className="text-red-400 hover:text-red-600 text-lg font-bold flex-shrink-0 leading-none cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {/* ── Customer Account Type (Unlocked even in locked mode for reassignment) ── */}
        <div>
          <div className="bg-surface rounded-2xl border border-border p-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
              <div className="flex items-center gap-2.5 flex-shrink-0">
                <div className="w-7 h-7 bg-navy/5 rounded-lg flex items-center justify-center text-navy">
                  <User className="w-4 h-4" />
                </div>
                <span className="text-sm font-bold text-navy tracking-tight">Customer Account</span>
              </div>

              <div className="inline-flex p-0.5 bg-surface-alt border border-border rounded-lg flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setForm(prev => ({
                      ...prev,
                      customer_type: 'walkin',
                      customer_id: null,
                      customer_name: 'Walk-in Customer'
                    }))
                  }}
                  className={`px-3 py-1.5 text-[11px] font-bold rounded-md transition-all ${
                    form.customer_type === 'walkin'
                      ? 'bg-navy text-white shadow-xs'
                      : 'text-text-secondary hover:text-navy'
                  }`}
                >
                  Walk-in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForm(prev => ({
                      ...prev,
                      customer_type: 'registered'
                    }))
                  }}
                  className={`px-3 py-1.5 text-[11px] font-bold rounded-md transition-all ${
                    form.customer_type === 'registered'
                      ? 'bg-primary text-white shadow-xs'
                      : 'text-text-secondary hover:text-primary'
                  }`}
                >
                  Registered
                </button>
              </div>

              {form.customer_type === 'registered' ? (
                <div className="flex items-center gap-3 flex-1 min-w-0 flex-wrap sm:flex-nowrap">
                  <select
                    value={form.customer_id || ''}
                    onChange={(e) => {
                      const selectedId = e.target.value ? parseInt(e.target.value) : null
                      const cust = registeredCustomers.find(c => c.id === selectedId)
                      if (cust) {
                        setForm(prev => ({
                          ...prev,
                          customer_id: cust.id,
                          customer_name: cust.name,
                          customer_type: 'registered'
                        }))
                      } else {
                        setForm(prev => ({ ...prev, customer_id: null, customer_name: '' }))
                      }
                    }}
                    className="flex-1 min-w-0 bg-surface border border-border rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-navy focus:border-primary focus:outline-none"
                  >
                    <option value="">-- Choose Registered Customer --</option>
                    {registeredCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {`CUST-${String(c.id).padStart(4, '0')} • ${c.name}${c.company ? ` (${c.company})` : ''} — Bal: ₹${parseFloat(c.current_balance || 0).toFixed(2)}`}
                      </option>
                    ))}
                  </select>

                  {selectedCustomerObj && (
                    <div className="flex items-center gap-3 text-[11px] bg-primary/5 border border-primary/20 px-3 py-1.5 rounded-lg text-navy flex-shrink-0">
                      <span className="font-bold">
                        ID: <span className="font-mono text-primary font-black">CUST-{String(selectedCustomerObj.id).padStart(4, '0')}</span>
                      </span>
                      <span className="font-bold">
                        Balance: <span className="font-mono text-emerald-700">₹{parseFloat(selectedCustomerObj.current_balance || 0).toFixed(2)}</span>
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <span className="font-mono text-[10px] bg-slate-100 text-slate-700 font-extrabold px-2 py-1 rounded border border-slate-200">WALK-IN</span>
              )}
            </div>
          </div>
        </div>

        {/* ── Main 3 Columns Layout ── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">

          {/* ── Column 1: Sender / Shipper Details ── */}
          <fieldset disabled={isGeneralLocked} className="contents">
          <div className="bg-surface rounded-2xl border border-border p-5 shadow-xs flex flex-col justify-between">
            <div>
              <RedBadge title="Shipper Details" icon={User} />


              <div className="space-y-2.5">
                <div ref={senderContainerRef} className="relative">
                  <CompactField label="Sender Full Name" required>
                    <input
                      type="text"
                      placeholder="Type name to autofill or enter new..."
                      value={form.sender_name}
                      onFocus={() => { if (filteredSenders.length > 0) setSenderSuggestionsOpen(true) }}
                      onChange={e => {
                        updateForm('sender_name', e.target.value)
                        setSenderSuggestionsOpen(true)
                      }}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-navy font-semibold"
                    />
                  </CompactField>

                  {/* Sender Autocomplete Dropdown */}
                  {senderSuggestionsOpen && filteredSenders.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-surface border border-border rounded-xl shadow-2xl z-50 max-h-64 overflow-y-auto divide-y divide-border animate-fade-in">
                      <div className="px-3 py-1.5 bg-red-50/70 text-[10px] font-extrabold text-primary uppercase tracking-wider flex items-center justify-between sticky top-0 backdrop-blur-xs">
                        <span>Saved Senders (Click to Autofill)</span>
                        <span className="text-[9px] text-text-tertiary">{filteredSenders.length} found</span>
                      </div>
                      {filteredSenders.map((s) => (
                        <div
                          key={s.id}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            handleSelectSender(s)
                          }}
                          className="px-3 py-2.5 hover:bg-surface-alt cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-extrabold text-[13px] text-navy truncate">
                              {s.name}
                            </div>
                            {s.company && (
                              <span className="text-[10px] uppercase font-bold text-text-tertiary px-1.5 py-0.5 bg-surface-alt rounded border border-border-light shrink-0">
                                {s.company}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[11px] text-text-secondary flex-wrap">
                            {s.phone && <span className="font-mono text-emerald-700 font-bold">{s.phone}</span>}
                            {s.phone && (s.city || s.state) && <span>•</span>}
                            {(s.city || s.state) && <span>{[s.city, s.state].filter(Boolean).join(', ')}</span>}
                            {s.gstin_no && (
                              <>
                                <span>•</span>
                                <span className="font-mono text-[10px] text-text-tertiary bg-gray-100 px-1 rounded">
                                  {s.gstin_type || 'Doc'}: {s.gstin_no}
                                </span>
                              </>
                            )}
                          </div>
                          {s.address && (
                            <div className="text-[10px] text-text-tertiary truncate mt-0.5">
                              {s.address}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <CompactField label="Company Name">
                  <input
                    type="text"
                    placeholder="Sender Company Name"
                    value={form.sender_company}
                    onChange={e => updateForm('sender_company', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                  />
                </CompactField>

                <CompactField label="Address Line 1" required>
                  <input
                    type="text"
                    placeholder="Flat / Building / Street"
                    value={form.sender_address}
                    onChange={e => updateForm('sender_address', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                  />
                </CompactField>

                <CompactField label="Address Line 2">
                  <input
                    type="text"
                    placeholder="Area / Landmark"
                    value={form.sender_address_2}
                    onChange={e => updateForm('sender_address_2', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                  />
                </CompactField>

                <div className="grid grid-cols-2 gap-2">
                  <CompactField label="City" required>
                    <input
                      type="text"
                      placeholder="City"
                      value={form.sender_city}
                      onChange={e => updateForm('sender_city', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                  <CompactField label="Pincode" required>
                    <input
                      type="text"
                      placeholder="Pincode"
                      value={form.sender_pincode}
                      onChange={e => updateForm('sender_pincode', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <CompactField label="State">
                    <input
                      type="text"
                      placeholder="State"
                      value={form.sender_state}
                      onChange={e => updateForm('sender_state', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                    />
                  </CompactField>
                  <CompactField label="Country">
                    <CountryAutocompleteInput
                      value={form.sender_country}
                      onChange={val => updateForm('sender_country', val)}
                      placeholder="Search Country (e.g. India, USA)"
                      className="w-full bg-transparent focus:outline-none text-[13px] text-primary font-bold uppercase pr-6"
                      countryList={countryList}
                    />
                  </CompactField>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <CompactField label="Phone 1 (API & Bill)" required highlight={!form.sender_phone}>
                    <input
                      type="tel"
                      placeholder="Admin Dispatch Phone (e.g. +91 99999 99999)"
                      value={form.sender_phone}
                      onChange={e => updateForm('sender_phone', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-medium"
                    />
                  </CompactField>
                  <CompactField label="Phone 2 (Customer Phone)">
                    <input
                      type="tel"
                      placeholder="Customer Phone / Alt Mobile"
                      value={form.sender_phone_2}
                      onChange={e => updateForm('sender_phone_2', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-medium"
                    />
                  </CompactField>
                </div>

                <CompactField label="Email Address">
                  <input
                    type="email"
                    placeholder="sender@example.com"
                    value={form.sender_email}
                    onChange={e => updateForm('sender_email', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                  />
                </CompactField>

                <div className="grid grid-cols-2 gap-2">
                  <CompactField label="Doc Type">
                    <select
                      value={normalizeDocType(form.sender_gstin_type, true)}
                      onChange={e => updateForm('sender_gstin_type', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer"
                    >
                      <option value="">Select</option>
                      <option value="GSTIN">GSTIN</option>
                      <option value="PAN">PAN</option>
                      <option value="Aadhaar Number">Aadhaar</option>
                      <option value="Passport">Passport</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="Driving License">Driving License</option>
                    </select>
                  </CompactField>
                  <CompactField label={/aadhaar|aadhar/i.test(form.sender_gstin_type) ? 'Aadhaar No. (12 Digits)' : 'Document Number'}>
                    <input
                      type="text"
                      placeholder={/aadhaar|aadhar/i.test(form.sender_gstin_type) ? '12-digit Aadhaar' : 'Doc No.'}
                      value={form.sender_gstin_no}
                      maxLength={/aadhaar|aadhar/i.test(form.sender_gstin_type) ? 12 : undefined}
                      onChange={e => {
                        let val = e.target.value
                        if (/aadhaar|aadhar/i.test(form.sender_gstin_type)) {
                          val = val.replace(/\D/g, '').slice(0, 12)
                        }
                        updateForm('sender_gstin_no', val)
                      }}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                </div>

                {/* KYC Documents Upload (Front & Back) */}
                <div className="mt-3 pt-3 border-t border-gray-100 space-y-2">
                  <label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <FileCheck className="w-3 h-3 text-primary" /> KYC Documents <span className="text-gray-400 font-normal">(Optional)</span>
                    </span>
                    <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                      Auto-attached to Vendor API
                    </span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {/* Document 1: Front / ID */}
                    <div>
                      <div className="text-[10px] text-gray-500 font-medium mb-1">Doc 1 (Front / ID)</div>
                      {kycFileName || form.kyc_file_url ? (
                        <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-lg px-2.5 py-2">
                          <FileCheck className="w-3.5 h-3.5 text-green-600 shrink-0" />
                          <span className="text-xs text-green-800 truncate flex-1 font-medium" title={kycFileName || form.kyc_doc_name}>
                            {kycFileName || form.kyc_doc_name || 'Doc 1 uploaded'}
                          </span>
                          <button type="button" onClick={() => removeKycDoc(1)} className="text-red-400 hover:text-red-600 transition-colors p-0.5">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <label className={`flex items-center gap-2 cursor-pointer bg-gray-50 hover:bg-blue-50 border border-dashed border-gray-300 hover:border-blue-400 rounded-lg px-2.5 py-2 transition-colors ${kycUploading ? 'opacity-50 pointer-events-none' : ''}`}>
                          {kycUploading ? <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin" /> : <Upload className="w-3.5 h-3.5 text-gray-400" />}
                          <span className="text-[11px] text-gray-600 font-medium">{kycUploading ? 'Uploading...' : 'Upload Doc 1'}</span>
                          <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={e => handleKycUpload(e, 1)} disabled={kycUploading} />
                        </label>
                      )}
                    </div>

                    {/* Document 2: Back / Address Proof */}
                    <div>
                      <div className="text-[10px] text-gray-500 font-medium mb-1">Doc 2 (Back / Optional)</div>
                      {kycFileName2 || form.kyc_file_url_2 ? (
                        <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-lg px-2.5 py-2">
                          <FileCheck className="w-3.5 h-3.5 text-green-600 shrink-0" />
                          <span className="text-xs text-green-800 truncate flex-1 font-medium" title={kycFileName2 || form.kyc_doc_name_2}>
                            {kycFileName2 || form.kyc_doc_name_2 || 'Doc 2 uploaded'}
                          </span>
                          <button type="button" onClick={() => removeKycDoc(2)} className="text-red-400 hover:text-red-600 transition-colors p-0.5">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <label className={`flex items-center gap-2 cursor-pointer bg-gray-50 hover:bg-blue-50 border border-dashed border-gray-300 hover:border-blue-400 rounded-lg px-2.5 py-2 transition-colors ${kycUploading2 ? 'opacity-50 pointer-events-none' : ''}`}>
                          {kycUploading2 ? <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin" /> : <Upload className="w-3.5 h-3.5 text-gray-400" />}
                          <span className="text-[11px] text-gray-600 font-medium">{kycUploading2 ? 'Uploading...' : 'Upload Doc 2'}</span>
                          <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={e => handleKycUpload(e, 2)} disabled={kycUploading2} />
                        </label>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          </fieldset>

          {/* ── Column 2: Receiver / Consignee Details ── */}
          <fieldset disabled={isGeneralLocked} className="contents">
          <div className="bg-surface rounded-2xl border border-border p-5 shadow-xs flex flex-col justify-between">
            <div>
              <RedBadge title="Consignee Details" icon={MapPin} />

              <div className="space-y-2.5">
                <div ref={receiverContainerRef} className="relative">
                  <CompactField label="Receiver Full Name" required highlight={!form.receiver_name && !form.receiver_company}>
                    <input
                      type="text"
                      placeholder="Type name to autofill or enter new..."
                      value={form.receiver_name}
                      onFocus={() => { if (filteredReceivers.length > 0) setReceiverSuggestionsOpen(true) }}
                      onChange={e => {
                        updateForm('receiver_name', e.target.value)
                        setReceiverSuggestionsOpen(true)
                      }}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-semibold"
                    />
                  </CompactField>

                  {/* Receiver Autocomplete Dropdown */}
                  {receiverSuggestionsOpen && filteredReceivers.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-surface border border-border rounded-xl shadow-2xl z-50 max-h-64 overflow-y-auto divide-y divide-border animate-fade-in">
                      <div className="px-3 py-1.5 bg-emerald-50/70 text-[10px] font-extrabold text-emerald-800 uppercase tracking-wider flex items-center justify-between sticky top-0 backdrop-blur-xs">
                        <span>Saved Receivers (Click to Autofill)</span>
                        <span className="text-[9px] text-text-tertiary">{filteredReceivers.length} found</span>
                      </div>
                      {filteredReceivers.map((r) => (
                        <div
                          key={r.id}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            handleSelectReceiver(r)
                          }}
                          className="px-3 py-2.5 hover:bg-surface-alt cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-extrabold text-[13px] text-navy truncate">
                              {r.name}
                            </div>
                            {r.company && (
                              <span className="text-[10px] uppercase font-bold text-text-tertiary px-1.5 py-0.5 bg-surface-alt rounded border border-border-light shrink-0">
                                {r.company}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[11px] text-text-secondary flex-wrap">
                            {r.phone && <span className="font-mono text-emerald-700 font-bold">{r.phone}</span>}
                            {r.phone && (r.city || r.country) && <span>•</span>}
                            {(r.city || r.country) && (
                              <span>{[r.city, r.state, r.country].filter(Boolean).join(', ')}</span>
                            )}
                            {r.gstin_no && (
                              <>
                                <span>•</span>
                                <span className="font-mono text-[10px] text-text-tertiary bg-gray-100 px-1 rounded">
                                  {r.gstin_type || 'Doc'}: {r.gstin_no}
                                </span>
                              </>
                            )}
                          </div>
                          {r.address && (
                            <div className="text-[10px] text-text-tertiary truncate mt-0.5">
                              {r.address}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <CompactField label="Company Name">
                  <input
                    type="text"
                    placeholder="Receiver Company Name"
                    value={form.receiver_company}
                    onChange={e => updateForm('receiver_company', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                  />
                </CompactField>

                <CompactField label="Address Line 1" required highlight={!form.receiver_address}>
                  <input
                    type="text"
                    placeholder="Street / House No."
                    value={form.receiver_address}
                    onChange={e => updateForm('receiver_address', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                  />
                </CompactField>

                <CompactField label="Address Line 2">
                  <input
                    type="text"
                    placeholder="Apt / Suite / Area"
                    value={form.receiver_address_2}
                    onChange={e => updateForm('receiver_address_2', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                  />
                </CompactField>

                <div className="grid grid-cols-2 gap-2">
                  <CompactField label="City" required highlight={!form.receiver_city}>
                    <input
                      type="text"
                      placeholder="City"
                      value={form.receiver_city}
                      onChange={e => updateForm('receiver_city', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                  <CompactField label="Pincode" required>
                    <input
                      type="text"
                      placeholder="Zip / Pincode"
                      value={form.receiver_pincode}
                      onChange={e => updateForm('receiver_pincode', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <CompactField label="State">
                    <input
                      type="text"
                      placeholder="State / Province"
                      value={form.receiver_state}
                      onChange={e => updateForm('receiver_state', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                    />
                  </CompactField>
                  <CompactField label="Country" required highlight={!form.receiver_country}>
                    <CountryAutocompleteInput
                      value={form.receiver_country}
                      onChange={val => updateForm('receiver_country', val)}
                      placeholder="Search Country (e.g. USA, UK)"
                      className="w-full bg-transparent focus:outline-none text-[13px] text-primary font-bold uppercase pr-6 placeholder-red-300"
                      countryList={countryList}
                    />
                  </CompactField>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <CompactField label="Phone 1 (API & Bill)" required highlight={!form.receiver_phone}>
                    <input
                      type="tel"
                      placeholder="+1 999 999 9999"
                      value={form.receiver_phone}
                      onChange={e => updateForm('receiver_phone', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                  <CompactField label="Phone 2 (Shipping Bill)">
                    <input
                      type="tel"
                      placeholder="Alt Phone / Mobile"
                      value={form.receiver_phone_2}
                      onChange={e => updateForm('receiver_phone_2', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                </div>

                <CompactField label="Email Address">
                  <input
                    type="email"
                    placeholder="receiver@example.com"
                    value={form.receiver_email}
                    onChange={e => updateForm('receiver_email', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                  />
                </CompactField>

                <div className="grid grid-cols-2 gap-2">
                  <CompactField label="Doc Type">
                    <select
                      value={normalizeDocType(form.receiver_gstin_type, false)}
                      onChange={e => updateForm('receiver_gstin_type', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer"
                    >
                      <option value="">Select</option>
                      <option value="Tax ID">Tax ID</option>
                      <option value="VAT">VAT</option>
                      <option value="Passport">Passport</option>
                      <option value="Aadhaar Number">Aadhaar</option>
                      <option value="PAN">PAN</option>
                      <option value="GSTIN">GSTIN</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="Driving License">Driving License</option>
                    </select>
                  </CompactField>
                  <CompactField label={/aadhaar|aadhar/i.test(form.receiver_gstin_type) ? 'Aadhaar No. (12 Digits)' : 'Document Number'}>
                    <input
                      type="text"
                      placeholder={/aadhaar|aadhar/i.test(form.receiver_gstin_type) ? '12-digit Aadhaar' : 'Doc No.'}
                      value={form.receiver_gstin_no}
                      maxLength={/aadhaar|aadhar/i.test(form.receiver_gstin_type) ? 12 : undefined}
                      onChange={e => {
                        let val = e.target.value
                        if (/aadhaar|aadhar/i.test(form.receiver_gstin_type)) {
                          val = val.replace(/\D/g, '').slice(0, 12)
                        }
                        updateForm('receiver_gstin_no', val)
                      }}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                </div>
              </div>
            </div>
          </div>
          </fieldset>

          {/* ── Column 3: Courier & Vendor API Details ── */}
          <div className="bg-surface rounded-2xl border border-border p-5 shadow-xs flex flex-col justify-between">
            <div>
              <RedBadge title="Courier & Vendor API" icon={Plug} />

              <div className="space-y-2.5">
                <fieldset disabled={isGeneralLocked} className="contents">
                {/* Vendor API Config Selection */}
                <CompactField label="Courier Vendor API">
                  <select
                    value={form.vendor_config_id}
                    disabled={isLocked}
                    onChange={e => {
                      const newId = e.target.value
                      updateForm('vendor_config_id', newId)
                      const newVendor = activeVendors.find(v => String(v.id) === String(newId))
                      const isPacific = newVendor?.name?.toLowerCase().includes('pacific') || newVendor?.vendor_code?.toLowerCase()?.includes('pacific')
                      const vendorCodes = safeArr(newVendor?.available_vendor_codes)
                      const isPace = newVendor?.vendor_code?.toLowerCase() === 'pace'
                      const defaultVendorCode = isPace ? vendorCodes[0]?.code || '' : newVendor?.vendor_code || ''
                      updateForm('vendor_code', isPacific ? 'PC' : defaultVendorCode)
                      
                      let defService = ''
                      const services = Array.isArray(newVendor?.available_services) ? newVendor.available_services : []
                      if (services.length > 0) {
                        defService = services[0].code || services[0].id || services[0].service || ''
                      }
                      updateForm('service_code', defService)

                      let defProduct = ''
                      const products = Array.isArray(newVendor?.available_product_codes) ? newVendor.available_product_codes : []
                      if (products.length > 0) {
                        defProduct = products[0].code || products[0].id || products[0].product || ''
                      }
                      updateForm('product_code', defProduct)

                      setCustomVendorMode(false)
                      setCustomServiceMode(false)
                      setCustomProductMode(false)
                    }}
                    className={`w-full bg-transparent focus:outline-none text-[13px] text-primary font-bold cursor-pointer ${isLocked ? 'cursor-not-allowed text-gray-500 opacity-75' : ''}`}
                  >
                    <option value="">— None (Local Only) —</option>
                    {activeVendors.map(v => (
                      <option key={v.id} value={v.id}>
                        {v.name} {v.vendor_code ? `(${v.vendor_code})` : ''}
                      </option>
                    ))}
                  </select>
                </CompactField>

                {form.vendor_config_id && (
                  <>
                    {/* Vendor Code — Only shown for Pacific, disabled with default value 'PC' */}
                    {isPacificVendor && (
                      <CompactField label="Vendor Code">
                        <input
                          type="text"
                          value="PC"
                          disabled
                          readOnly
                          className="w-full bg-gray-100/80 text-gray-500 text-[13px] font-bold cursor-not-allowed border border-gray-200 rounded px-2.5 py-1 select-none"
                        />
                      </CompactField>
                    )}

                    {selectedVendor?.vendor_code?.toLowerCase() === 'pace' && (
                      <CompactField label="Vendor Code">
                        <select
                          value={form.vendor_code}
                          onChange={e => updateForm('vendor_code', e.target.value)}
                          className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer font-bold"
                        >
                          <option value="">— Select Vendor Code —</option>
                          {vendorVendorCodes.map(({ code, label }) => (
                            <option key={code} value={code}>{code}{label && label !== code ? ` — ${label}` : ''}</option>
                          ))}
                        </select>
                      </CompactField>
                    )}

                    {/* Rate Sheet Destination Option Dropdown — Rendered automatically when a country has multiple options in the sheet */}
                    {(destinationVariants.length > 1 || (isMalaysiaWorkbook && destinationVariants.length === 1)) && (
                      <CompactField label="Rate Sheet Destination Option">
                        <select
                          value={quoteDestination}
                          onChange={e => handleVariantChange(e.target.value)}
                          className="w-full bg-transparent focus:outline-none text-[13px] text-purple-900 font-bold cursor-pointer"
                        >
                          {destinationVariants.map((v, i) => (
                            <option key={i} value={v.destination}>
                              {v.label} {v.is_duty_paid ? '🛡️ (Duty Paid)' : ''}
                            </option>
                          ))}
                        </select>
                      </CompactField>
                    )}

                    {/* Service Code */}
                    {vendorRequiresField('service_code') && (
                      <CompactField label="Service Code">
                        {customServiceMode ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={form.service_code}
                              onChange={e => updateForm('service_code', e.target.value)}
                              placeholder="e.g. SPX, STD"
                              className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                            />
                            <button
                              type="button"
                              onClick={() => setCustomServiceMode(false)}
                              className="text-[10px] text-gray-500 underline"
                            >
                              Reset
                            </button>
                          </div>
                        ) : countryFilteredServices.length > 0 ? (
                          <select
                            value={form.service_code}
                            onChange={e => {
                              if (e.target.value === '__custom__') {
                                setCustomServiceMode(true)
                                updateForm('service_code', '')
                              } else {
                                updateForm('service_code', e.target.value)
                              }
                            }}
                            className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer font-bold"
                          >
                            <option value="">— Select Service —</option>
                            {countryFilteredServices.map((svc, i) => (
                              <option key={i} value={svc.code}>
                                {svc.code} {svc.label && svc.label !== svc.code ? `— ${svc.label}` : ''}{svc.duty_paid === 'Yes' ? ' 🛡️ DDP' : ''}
                              </option>
                            ))}
                            <option value="__custom__">Custom Service Code...</option>
                          </select>
                        ) : (destCountry && isRatesApiEnabled && countryServicesData?.ok && countryFilteredServices.length === 0) ? (
                          <div className="flex items-center justify-between gap-1 py-0.5">
                            <span className="text-[11px] text-amber-700 italic truncate" title={`No services available for ${destCountry}`}>
                              No services for {destCountry}
                            </span>
                            <button
                              type="button"
                              onClick={() => setCustomServiceMode(true)}
                              className="text-[10px] text-red-600 font-bold underline shrink-0"
                            >
                              Custom
                            </button>
                          </div>
                        ) : vendorServices.length > 0 ? (
                          <select
                            value={form.service_code}
                            onChange={e => {
                              if (e.target.value === '__custom__') {
                                setCustomServiceMode(true)
                                updateForm('service_code', '')
                              } else {
                                updateForm('service_code', e.target.value)
                              }
                            }}
                            className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer font-bold"
                          >
                            <option value="">— Config Default —</option>
                            {vendorServices.map((svc, i) => (
                              <option key={i} value={svc.code}>
                                {svc.code} {svc.label && svc.label !== svc.code ? `— ${svc.label}` : ''}
                              </option>
                            ))}
                            <option value="__custom__">Custom Service Code...</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={form.service_code}
                            onChange={e => updateForm('service_code', e.target.value)}
                            placeholder="e.g. SPX, STD"
                            className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                          />
                        )}
                      </CompactField>
                    )}

                    {/* Product Code */}
                    {vendorRequiresField('product_code') && (
                      <CompactField label="Product Code">
                        {customProductMode ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={form.product_code}
                              onChange={e => updateForm('product_code', e.target.value)}
                              placeholder="e.g. SPX, DOX"
                              className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                            />
                            <button
                              type="button"
                              onClick={() => setCustomProductMode(false)}
                              className="text-[10px] text-gray-500 underline"
                            >
                              Reset
                            </button>
                          </div>
                        ) : vendorProductRestrictions && filteredProductCodes.length > 0 ? (
                          <select
                            value={form.product_code}
                            onChange={e => {
                              if (e.target.value === '__custom__') {
                                setCustomProductMode(true)
                                updateForm('product_code', '')
                              } else {
                                updateForm('product_code', e.target.value)
                              }
                            }}
                            className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer font-bold"
                          >
                            <option value="">— Select / Auto —</option>
                            {filteredProductCodes.map((pc, i) => (
                              <option key={i} value={pc.code} disabled={!pc.eligible}>
                                {pc.code} {pc.label && pc.label !== pc.code ? `— ${pc.label}` : ''} {!pc.eligible ? `(${pc.reason})` : ''}
                              </option>
                            ))}
                            <option value="__custom__">Custom Product Code...</option>
                          </select>
                        ) : vendorProductCodes.length > 0 ? (
                          <select
                            value={form.product_code}
                            onChange={e => {
                              if (e.target.value === '__custom__') {
                                setCustomProductMode(true)
                                updateForm('product_code', '')
                              } else {
                                updateForm('product_code', e.target.value)
                              }
                            }}
                            className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 cursor-pointer font-bold"
                          >
                            <option value="">— Select / Auto —</option>
                            {vendorProductCodes.map((pc, i) => (
                              <option key={i} value={pc.code}>
                                {pc.code} {pc.label && pc.label !== pc.code ? `— ${pc.label}` : ''}
                              </option>
                            ))}
                            <option value="__custom__">Custom Product Code...</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={form.product_code}
                            onChange={e => updateForm('product_code', e.target.value)}
                            placeholder="e.g. SPX, DOX"
                            className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 uppercase"
                          />
                        )}
                      </CompactField>
                    )}
                  </>
                )}
                </fieldset>

                {/* Payment Mode & Charges — Editable even when shipment is locked if allowPostPushEdit is enabled */}
                <fieldset disabled={isBillingLocked} className="contents">
                <div className="space-y-2">
                  <CompactField label="Payment Mode">
                    <select
                      value={form.payment_mode}
                      onChange={e => updateForm('payment_mode', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-bold cursor-pointer"
                    >
                      <option value="prepaid">Prepaid</option>
                      <option value="cod">COD</option>
                      <option value="credit">Account Credit</option>
                    </select>
                  </CompactField>

                  {/* Final Chargeable Weight — editable override, for bill/invoice only */}
                  <CompactField label="Final Chargeable Wt (kg)">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={usesLiveRate ? rateSheetResult?.chargeable_weight ?? (liveWeightOverride || liveQuoteWeight || '') : finalChargeableWeight}
                      onChange={e => {
                        const val = e.target.value
                        if (usesLiveRate) {
                          setLiveWeightOverride(val)
                          return
                        }
                        setFinalChargeableWeight(val)
                        // Recalculate shipping charge using rate_per_kg only on new bookings, not drafts/edits
                        const rate = parseFloat(form.rate_per_kg) || 0
                        if (!editId && rate > 0 && parseFloat(val) > 0) {
                          setForm(prev => ({
                            ...prev,
                            shipping_charge: String((rate * parseFloat(val)).toFixed(2))
                          }))
                        }
                      }}
                      className="w-full bg-transparent focus:outline-none text-[13px] font-bold text-navy text-right"
                    />
                  </CompactField>

                  {/* ── Fetch Rate from Live Rates API ── */}
                  {!isRatesApiEnabled ? (
                    <div className="border border-gray-200 bg-gray-50/70 rounded-xl p-2.5 my-1 text-[11px] text-gray-500 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Sparkles className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        Live Rates API is turned OFF in Settings — Standard manual rate calculation active.
                      </span>
                    </div>
                  ) : (
                    <div className={`border rounded-xl p-2.5 my-1 shadow-xs transition ${
                      takeRateFromSheet
                        ? 'bg-gradient-to-r from-red-50 to-rose-50 border-red-300'
                        : 'bg-gray-50/70 border-gray-200'
                    }`}>
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={takeRateFromSheet}
                            onChange={(e) => {
                              const val = e.target.checked
                              setTakeRateFromSheet(val)
                              setApiRateError(null)
                              if (!val) setLiveWeightOverride('')
                            }}
                            className="w-4 h-4 text-red-600 rounded border-gray-300 focus:ring-red-500 cursor-pointer accent-red-600"
                          />
                          <span className="text-[12px] font-bold text-gray-900 flex items-center gap-1.5">
                            <Sparkles className={`w-3.5 h-3.5 ${takeRateFromSheet ? 'text-red-600' : 'text-gray-400'}`} />
                            Fetch rate from Live Rates API
                          </span>
                        </label>

                        {takeRateFromSheet && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => fetchRateFromSheet(true)}
                              disabled={rateSheetLoading}
                              className="text-[10px] font-bold text-red-700 bg-white border border-red-200 hover:bg-red-50 px-2 py-0.5 rounded-lg transition flex items-center gap-1 cursor-pointer disabled:opacity-50 shadow-xs"
                              title="Calculate rate live from rates.princeexp.com"
                            >
                              <RefreshCw className={`w-3 h-3 ${rateSheetLoading ? 'animate-spin' : ''}`} />
                              {rateSheetLoading ? 'Evaluating...' : 'Recalculate (API)'}
                            </button>
                            <a
                              href="/rates"
                              target="_blank"
                              rel="noreferrer"
                              className="text-[10px] font-bold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 px-2 py-0.5 rounded-lg transition cursor-pointer shadow-xs"
                              title="Open live Rates API Sandbox & Explorer"
                            >
                              API Console ↗
                            </a>
                          </div>
                        )}
                      </div>

                      {!takeRateFromSheet && (
                        <p className="text-[10px] text-gray-500 mt-1 pl-6">
                          Default calculation active (Rate/Kg × Chargeable Weight) or enter custom rates below.
                        </p>
                      )}

                      {takeRateFromSheet && !form.vendor_config_id && (
                        <div className="mt-1.5 pt-1.5 border-t border-amber-200 text-[11px] text-amber-800 flex items-center gap-1.5 font-medium pl-1">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          Please select a Vendor above — live API rates will generate automatically.
                        </div>
                      )}

                      {/* API Rate Error / Fallback Banner */}
                      {takeRateFromSheet && apiRateError && (
                        <div className="mt-2 pt-2 border-t border-amber-200 text-[11px] space-y-1">
                          <div className="flex items-start gap-1.5 text-amber-900 bg-amber-50 p-2 rounded-lg border border-amber-200">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-bold">API rate unavailable:</span> {apiRateError}
                              <div className="text-[10.5px] text-amber-800 mt-0.5 font-medium">
                                Turn off live rates to enter a manual charge.
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {takeRateFromSheet && form.vendor_config_id && rateSheetResult?.vendor_rate !== undefined && (
                        <div className="mt-2 pt-2 border-t border-red-200/70 text-[11px] space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5 truncate">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                              <span className="font-extrabold text-emerald-900">
                                {selectedVendor?.name || 'Vendor'} Live Rate: ₹{rateSheetResult.vendor_rate}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowCalculationBreakdown(prev => !prev)}
                              className="text-[10px] font-bold text-red-700 hover:text-red-900 bg-red-100/70 hover:bg-red-200/70 px-2 py-0.5 rounded transition cursor-pointer flex items-center gap-1 shrink-0"
                            >
                              <Sparkles className="w-2.5 h-2.5" />
                              {showCalculationBreakdown ? 'Hide Breakdown' : 'Calculation Details'}
                            </button>
                          </div>

                          {/* Quick Formula Banner */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-gray-700 bg-white/80 rounded-lg px-2 py-1 border border-red-100">
                            <span className="font-bold text-gray-900 shrink-0">
                              {rateSheetResult.active_slab || rateSheetResult.sheet_name || 'API Engine'}
                            </span>
                            {rateSheetResult.transit_time && (
                              <>
                                <span className="text-gray-300">•</span>
                                <span className="text-amber-700 font-semibold">{rateSheetResult.transit_time}</span>
                              </>
                            )}
                            {rateSheetResult.remote_status && rateSheetResult.remote_status !== 'NONE' && (
                              <>
                                <span className="text-gray-300">•</span>
                                <span className={`px-1.5 py-0.2 rounded font-bold text-[9px] ${
                                  rateSheetResult.remote_status === 'YES' 
                                    ? 'bg-amber-100 text-amber-900 border border-amber-300' 
                                    : rateSheetResult.remote_status === 'BOTH'
                                    ? 'bg-blue-100 text-blue-900 border border-blue-300'
                                    : 'bg-green-100 text-green-900 border border-green-300'
                                }`}>
                                  {rateSheetResult.remote_status === 'YES' && '⚠️ Remote Area'}
                                  {rateSheetResult.remote_status === 'BOTH' && 'ℹ️ Partial Remote Area'}
                                  {rateSheetResult.remote_status === 'NO' && '✓ Non-Remote Area'}
                                </span>
                              </>
                            )}
                            {rateSheetResult.duty_paid && (
                              <>
                                <span className="text-gray-300">•</span>
                                <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 border border-purple-200 font-bold text-[9px]">
                                  Duty: {rateSheetResult.duty_paid}
                                </span>
                              </>
                            )}
                            {(selectedDestinationVariant || form.destination_variant) && (
                              <>
                                <span className="text-gray-300">•</span>
                                <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold text-[9px]">
                                  Option: {selectedDestinationVariant || form.destination_variant}
                                </span>
                              </>
                            )}
                            {rateSheetResult.formula && (
                              <>
                                <span className="text-gray-300">•</span>
                                <span className="truncate font-mono">{rateSheetResult.formula}</span>
                              </>
                            )}
                          </div>

                          {/* Detailed Calculation Breakdown Drawer */}
                          {showCalculationBreakdown && (
                            <div className="mt-1.5 p-2.5 bg-white rounded-xl border border-red-200 shadow-sm text-[10px] space-y-2">
                              <div className="flex items-center justify-between pb-1 border-b border-gray-100 text-gray-700 font-bold">
                                <span className="flex items-center gap-1">
                                  <Sparkles className="w-3 h-3 text-red-600" />
                                  Live Rates API Evaluation
                                </span>
                                <span className="text-red-600 font-mono font-bold">₹{rateSheetResult.vendor_rate}</span>
                              </div>

                              <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-gray-600 pt-0.5">
                                <div><span className="font-semibold text-gray-800">Destination:</span> {rateSheetResult.country} {rateSheetResult.zone ? `(${rateSheetResult.zone})` : ''}</div>
                                <div><span className="font-semibold text-gray-800">Service:</span> {rateSheetResult.service_code || form.service_code || '—'}</div>
                                <div><span className="font-semibold text-gray-800">Actual Wt:</span> {rateSheetResult.actual_weight} kg</div>
                                <div><span className="font-semibold text-gray-800">Chargeable:</span> {rateSheetResult.chargeable_weight} kg</div>
                                {rateSheetResult.active_slab && <div><span className="font-semibold text-gray-800">Tariff Slab:</span> {rateSheetResult.active_slab}</div>}
                                {rateSheetResult.transit_time && <div><span className="font-semibold text-gray-800">Transit Time:</span> {rateSheetResult.transit_time}</div>}
                                {rateSheetResult.remote_status && rateSheetResult.remote_status !== 'NONE' && (
                                  <div>
                                    <span className="font-semibold text-gray-800">Remote Area:</span>{' '}
                                    <span className={`font-bold ${rateSheetResult.remote_status === 'YES' ? 'text-amber-700' : rateSheetResult.remote_status === 'BOTH' ? 'text-blue-700' : 'text-green-700'}`}>
                                      {rateSheetResult.remote_status === 'BOTH' ? 'YES/NO (Conditional)' : rateSheetResult.remote_status}
                                    </span>
                                  </div>
                                )}
                                {rateSheetResult.duty_paid && (
                                  <div><span className="font-semibold text-gray-800">Duty Paid:</span> <span className="font-bold text-purple-700">{rateSheetResult.duty_paid}</span></div>
                                )}
                              </div>

                              {rateSheetResult.formula && (
                                <div className="pt-1.5 border-t border-gray-100">
                                  <span className="font-bold text-gray-800">Formula:</span>
                                  <div className="mt-0.5 p-1.5 bg-gray-50 rounded font-mono text-[10px] text-gray-900 border border-gray-200 break-words">
                                    {rateSheetResult.formula}
                                  </div>
                                </div>
                              )}

                              {rateSheetResult.steps && rateSheetResult.steps.length > 0 && (
                                <div className="space-y-0.5 pt-1">
                                  <span className="font-bold text-gray-700">Calculation Steps:</span>
                                  <div className="space-y-1 pl-0.5">
                                    {rateSheetResult.steps.map((st, i) => (
                                      <div key={i} className="text-gray-600 bg-gray-50 p-1 rounded text-[9.5px]">
                                        <span className="font-bold text-gray-800">{st.title || `Step ${st.step}`}:</span> {st.detail}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px] text-gray-500 font-semibold px-0.5 pt-0.5">
                    <span>Shipping Charges & Rates</span>
                    <span className="text-[10px] text-gray-600 bg-gray-100 px-2 py-0.5 rounded font-normal">
                      Custom editable
                    </span>
                  </div>

                  {rateSheetResult?.profit_margin_amount > 0 && (
                    <div className="bg-emerald-50/90 border border-emerald-200 rounded-xl px-2.5 py-1.5 text-[11px] text-emerald-850 flex items-center justify-between">
                      <span className="flex items-center gap-1 font-semibold text-emerald-800">
                        <TrendingUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        Profit Margin Added:
                      </span>
                      <span className="font-mono text-[10.5px] text-emerald-900">
                        Base: <span className="font-bold">₹{parseFloat(rateSheetResult.base_vendor_cost || 0).toFixed(2)}</span> + Profit: <span className="font-bold text-emerald-700">₹{parseFloat(rateSheetResult.profit_margin_amount || 0).toFixed(2)}</span> ({rateSheetResult.profit_percentage}%)
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <CompactField label="Rate / Kg (₹)">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={billRatePerKg || ''}
                        readOnly={usesLiveRate}
                        onChange={e => {
                          const rateVal = e.target.value
                          const chgWt = parseFloat(finalChargeableWeight) || parseFloat(form.chargeable_weight) || parseFloat(form.weight) || 0
                          const calcTotal = (parseFloat(rateVal) > 0 && chgWt > 0)
                            ? String((parseFloat(rateVal) * chgWt).toFixed(2))
                            : form.shipping_charge
                          setForm(prev => ({
                            ...prev,
                            rate_per_kg: rateVal,
                            shipping_charge: calcTotal
                          }))
                        }}
                        className="w-full bg-transparent focus:outline-none text-[13px] font-semibold text-right text-gray-800"
                      />
                    </CompactField>

                    <CompactField label="Shipping Charge (₹)">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={billShippingCharge || ''}
                        readOnly={usesLiveRate}
                        onChange={e => {
                          const val = e.target.value
                          const chgWt = parseFloat(finalChargeableWeight) || parseFloat(form.chargeable_weight) || parseFloat(form.weight) || 0
                          const calcRate = (parseFloat(val) > 0 && chgWt > 0)
                            ? String((parseFloat(val) / chgWt).toFixed(2))
                            : form.rate_per_kg
                          setForm(prev => ({
                            ...prev,
                            shipping_charge: val,
                            rate_per_kg: calcRate
                          }))
                        }}
                        className="w-full bg-transparent focus:outline-none text-[13px] font-bold text-primary text-right"
                      />
                    </CompactField>
                  </div>

                  {/* Extra Charge & Final Shipping Charge — bill/invoice only, NOT sent to API */}
                  <div className="grid grid-cols-2 gap-2">
                    <CompactField label="Extra Charge (₹)">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={extraCharge}
                        onChange={e => setExtraCharge(e.target.value)}
                        className="w-full bg-transparent focus:outline-none text-[13px] font-semibold text-right text-gray-800"
                      />
                    </CompactField>
                    <CompactField label="Final Shipping (₹)">
                      <input
                        type="text"
                        readOnly
                        value={finalShippingCharge}
                        className="w-full bg-transparent focus:outline-none text-[13px] font-extrabold text-primary text-right cursor-default"
                      />
                    </CompactField>
                  </div>
                </div>
                </fieldset>

                <fieldset disabled={isGeneralLocked} className="contents">

                {form.payment_mode === 'cod' && (
                  <CompactField label="COD Amount (₹)" required>
                    <input
                      type="number"
                      placeholder="0.00"
                      value={form.cod_amount}
                      onChange={e => updateForm('cod_amount', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-primary font-bold text-right"
                    />
                  </CompactField>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <CompactField label="Order Ref No.">
                    <input
                      type="text"
                      placeholder="e.g. ORD-1002"
                      value={form.order_reference}
                      onChange={e => updateForm('order_reference', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                  <CompactField label="Remarks">
                    <input
                      type="text"
                      placeholder="Handling instructions"
                      value={form.remarks}
                      onChange={e => updateForm('remarks', e.target.value)}
                      className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
                    />
                  </CompactField>
                </div>
                </fieldset>
              </div>
            </div>
          </div>

        </div>

        {/* ── Main Section 2: Package & Weight Specs & Commercial Invoice ── */}
        <fieldset disabled={isGeneralLocked && !allowPostPushEdit} className="contents">
        <div className="bg-surface rounded-2xl border border-border p-5 shadow-xs">
          <RedBadge title="Package & Weight Specifications" icon={Package} />

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5 mb-4">
            <CompactField label="Package Type">
              <select
                value={form.package_type}
                onChange={e => updateForm('package_type', e.target.value)}
                className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-bold cursor-pointer"
              >
                <option value="parcel">Parcel</option>
                <option value="document">Document / DOX</option>
                <option value="cover">Cover / Flyer</option>
                <option value="box">Box / Heavy</option>
              </select>
            </CompactField>

            <CompactField label="No. of Pieces">
              <input
                type="number"
                min="1"
                value={form.no_of_pieces}
                onChange={e => handlePiecesChange(e.target.value)}
                onBlur={() => { if (!form.no_of_pieces || parseInt(form.no_of_pieces) < 1) handlePiecesChange(String(parcels.length || 1)) }}
                className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-bold text-center"
              />
            </CompactField>

            <CompactField label="Declared Value (₹)">
              <input
                type="number"
                placeholder="Declared value"
                value={form.declared_value}
                onChange={e => updateForm('declared_value', e.target.value)}
                className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800 font-semibold"
              />
            </CompactField>

            <CompactField label="Content Description">
              <input
                type="text"
                placeholder="Items / Goods inside"
                value={form.content_description}
                onChange={e => updateForm('content_description', e.target.value)}
                className="w-full bg-transparent focus:outline-none text-[13px] text-gray-800"
              />
            </CompactField>
          </div>

          {/* Weights and Dimensions Table */}
          <div className="border border-border rounded-xl overflow-hidden bg-surface">
            {/* Section Header */}
            <div className="bg-navy text-white px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider flex items-center justify-between">
              <span>Weights and Dimensions</span>
              <button
                type="button"
                onClick={addParcel}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                title="Add Another Box"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Box
              </button>
            </div>

            {/* Summary Row */}
            <div className="grid grid-cols-4 border-b border-border bg-surface-alt/40">
              <div className="px-4 py-3 border-r border-border">
                <span className="text-[10px] font-extrabold uppercase text-text-secondary block mb-1 tracking-wider">PCS</span>
                <input
                  type="number"
                  min="1"
                  value={form.no_of_pieces}
                  onChange={e => handlePiecesChange(e.target.value)}
                  onBlur={() => { if (!form.no_of_pieces || parseInt(form.no_of_pieces) < 1) handlePiecesChange(String(parcels.length || 1)) }}
                  className="w-full bg-transparent focus:outline-none text-[14px] text-navy font-bold"
                />
              </div>
              <div className="px-4 py-3 border-r border-border">
                <span className="text-[10px] font-extrabold uppercase text-text-secondary block mb-1 tracking-wider">Actual Weight (kg)</span>
                <input
                  type="text"
                  readOnly
                  value={form.weight ? parseFloat(form.weight).toFixed(2) : '0.00'}
                  className="w-full bg-transparent focus:outline-none text-[14px] text-navy font-bold cursor-default"
                />
              </div>
              <div className="px-4 py-3 border-r border-border bg-navy/5">
                <span className="text-[10px] font-extrabold uppercase text-navy block mb-1 tracking-wider">Volumetric Weight</span>
                <input
                  type="text"
                  readOnly
                  value={form.volumetric_weight ? parseFloat(form.volumetric_weight).toFixed(2) : '0.00'}
                  className="w-full bg-transparent focus:outline-none text-[14px] text-navy font-extrabold"
                />
              </div>
              <div className="px-4 py-3 bg-primary/5">
                <span className="text-[10px] font-extrabold uppercase text-primary block mb-1 tracking-wider">Chargeable Weight</span>
                <input
                  type="text"
                  readOnly
                  value={form.chargeable_weight ? parseFloat(form.chargeable_weight).toFixed(2) : '0.00'}
                  className="w-full bg-transparent focus:outline-none text-[14px] text-primary font-extrabold"
                />
              </div>
            </div>

            {/* Per-Parcel Table Header */}
            <div className="grid grid-cols-[1fr_1.2fr_1fr_1fr_1fr_1.2fr_1.2fr_110px] bg-surface-alt text-[10px] font-bold uppercase text-text-tertiary tracking-wider border-b border-border">
              <div className="px-3 py-2 text-center border-r border-border">Box No.</div>
              <div className="px-3 py-2 text-center border-r border-border">Actual Wt(Kg.)</div>
              <div className="px-3 py-2 text-center border-r border-border">L(CM)</div>
              <div className="px-3 py-2 text-center border-r border-border">B(CM)</div>
              <div className="px-3 py-2 text-center border-r border-border">H(CM)</div>
              <div className="px-3 py-2 text-center border-r border-border">Volumetric Wt(Kg.)</div>
              <div className="px-3 py-2 text-center border-r border-border">Chargeable Wt(Kg.)</div>
              <div className="px-2 py-2 text-center">Action</div>
            </div>

            {/* Per-Parcel Data Rows */}
            {parcels.map((p, pIdx) => (
              <div key={pIdx} className="grid grid-cols-[1fr_1.2fr_1fr_1fr_1fr_1.2fr_1.2fr_110px] text-[13px] items-center hover:bg-surface-hover transition-colors border-b border-border-light last:border-0 py-1">
                <div className="px-2 py-1 border-r border-border-light">
                  <input type="text" value={p.box_no} readOnly className="w-full bg-transparent focus:outline-none text-xs text-center font-bold text-text-secondary" />
                </div>
                <div className="px-2 py-1 border-r border-border-light">
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={p.weight ?? ''}
                    onChange={e => {
                      updateParcel(pIdx, 'weight', e.target.value)
                      if (parcels.length === 1) updateForm('weight', e.target.value)
                    }}
                    className="w-full bg-transparent focus:outline-none text-xs text-center font-bold text-navy"
                  />
                </div>
                <div className="px-2 py-1 border-r border-border-light">
                  <input
                    type="number"
                    placeholder="L"
                    value={p.length ?? ''}
                    onChange={e => {
                      updateParcel(pIdx, 'length', e.target.value)
                      if (parcels.length === 1) updateForm('length', e.target.value)
                    }}
                    className="w-full bg-transparent focus:outline-none text-xs text-center text-text-primary"
                  />
                </div>
                <div className="px-2 py-1 border-r border-border-light">
                  <input
                    type="number"
                    placeholder="B"
                    value={p.breadth ?? ''}
                    onChange={e => {
                      updateParcel(pIdx, 'breadth', e.target.value)
                      if (parcels.length === 1) updateForm('breadth', e.target.value)
                    }}
                    className="w-full bg-transparent focus:outline-none text-xs text-center text-text-primary"
                  />
                </div>
                <div className="px-2 py-1 border-r border-border-light">
                  <input
                    type="number"
                    placeholder="H"
                    value={p.height ?? ''}
                    onChange={e => {
                      updateParcel(pIdx, 'height', e.target.value)
                      if (parcels.length === 1) updateForm('height', e.target.value)
                    }}
                    className="w-full bg-transparent focus:outline-none text-xs text-center text-text-primary"
                  />
                </div>
                <div className="px-2 py-1 border-r border-border-light">
                  <input
                    type="text"
                    readOnly
                    value={p.volumetric_weight ? parseFloat(p.volumetric_weight).toFixed(2) : '0.00'}
                    className="w-full bg-transparent focus:outline-none text-xs text-center font-bold text-navy"
                  />
                </div>
                <div className="px-2 py-1 border-r border-border-light">
                  <input
                    type="text"
                    readOnly
                    value={p.chargeable_weight ? parseFloat(p.chargeable_weight).toFixed(2) : '0.00'}
                    className="w-full bg-transparent focus:outline-none text-xs text-center font-extrabold text-primary"
                  />
                </div>
                <div className="px-1 text-center">
                  {parcels.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => removeParcel(pIdx)}
                      className="text-danger/70 hover:text-danger hover:bg-danger/10 p-1.5 rounded transition-colors cursor-pointer inline-flex items-center justify-center"
                      title={`Remove Box ${p.box_no || pIdx + 1}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="text-[11px] text-text-tertiary select-none">-</span>
                  )}
                </div>
              </div>
            ))}

            {/* Table Footer with Add Box button & Total Count */}
            <div className="p-2.5 bg-surface-alt/40 border-t border-border flex justify-between items-center">
              <button
                type="button"
                onClick={addParcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-navy/5 hover:bg-navy/10 text-navy font-bold text-xs rounded-lg transition-colors cursor-pointer border border-navy/20"
              >
                <Plus className="w-3.5 h-3.5 text-navy" />
                Add Box
              </button>
              <span className="text-[11px] text-text-secondary font-medium">
                Total Boxes: <strong className="text-navy font-bold">{parcels.length}</strong>
              </span>
            </div>
          </div>

          <p className="text-[11px] text-text-tertiary mt-2 italic">
            * Volumetric weight = (L×B×H / 5000) × PCS. Chargeable weight = max(Actual, Volumetric).
          </p>
        </div>

        {/* ── Create Shipment Invoice Section ── */}
        <div className="bg-surface rounded-2xl border border-border p-5 shadow-xs">
          <button
            type="button"
            onClick={() => setShowShipmentInvoice(!showShipmentInvoice)}
            className="w-full flex items-center justify-between cursor-pointer"
          >
            <RedBadge title="Create Shipment Invoice" icon={Receipt} />
            <ChevronDown className={`w-4 h-4 text-navy transition-transform duration-200 ${showShipmentInvoice ? 'rotate-180' : ''}`} />
          </button>

          {showShipmentInvoice && (
            <div className="mt-4 animate-slide-down">
              {/* Invoice Meta Row */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
                <CompactField label="Invoice Type">
                  <select
                    value={form.invoice_type || 'INVOICE'}
                    onChange={e => updateForm('invoice_type', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-navy font-bold cursor-pointer"
                  >
                    <option value="INVOICE">Invoice</option>
                    <option value="PROFORMA">Proforma Invoice</option>
                  </select>
                </CompactField>
                <CompactField label="Currency">
                  <select
                    value={form.invoice_currency}
                    onChange={e => updateForm('invoice_currency', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-navy font-bold cursor-pointer"
                  >
                    <option value="INR">INR</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                    <option value="AED">AED</option>
                  </select>
                </CompactField>
                <CompactField label="Incoterms">
                  <select
                    value={form.terms_of_trade}
                    onChange={e => updateForm('terms_of_trade', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-navy font-bold cursor-pointer"
                  >
                    <option value="CIF">CIF</option>
                    <option value="FOB">FOB</option>
                    <option value="DDP">DDP</option>
                    <option value="DDU">DDU</option>
                  </select>
                </CompactField>
                <CompactField label="Note / Export Reason">
                  <input
                    type="text"
                    placeholder="e.g. Gift, Commercial, Personal Use"
                    value={form.invoice_note || ''}
                    onChange={e => updateForm('invoice_note', e.target.value)}
                    className="w-full bg-transparent focus:outline-none text-[13px] text-text-primary"
                  />
                </CompactField>
              </div>

              {/* Invoice Items Table */}
              <div className="border border-border rounded-xl bg-surface">
                {/* Table Header */}
                <div className="bg-navy text-white grid grid-cols-[40px_45px_1fr_95px_70px_65px_80px_70px_80px_85px_45px] text-[10px] font-bold uppercase tracking-wider">
                  <div className="px-1.5 py-2.5 text-center">SR</div>
                  <div className="px-1.5 py-2.5 text-center">Box</div>
                  <div className="px-1.5 py-2.5">Description</div>
                  <div className="px-1.5 py-2.5 text-center">HS Code</div>
                  <div className="px-1.5 py-2.5 text-center">Unit</div>
                  <div className="px-1.5 py-2.5 text-center">Qty</div>
                  <div className="px-1.5 py-2.5 text-right">Unit Wt</div>
                  <div className="px-1.5 py-2.5 text-right">Cost</div>
                  <div className="px-1.5 py-2.5 text-right">Rate</div>
                  <div className="px-1.5 py-2.5 text-right">Amount</div>
                  <div className="px-1.5 py-2.5 text-center">×</div>
                </div>

                {/* Item Rows */}
                {invoiceItems.map((item, idx) => (
                  <div
                    key={idx}
                    className={`grid grid-cols-[40px_45px_1fr_95px_70px_65px_80px_70px_80px_85px_45px] border-t border-border-light text-[13px] items-center hover:bg-surface-hover transition-colors py-1 ${activeItemSuggestionIndex === idx ? 'relative z-50' : 'relative z-0'}`}
                  >
                    <div className="px-1.5 py-1 text-center text-xs font-bold text-text-tertiary">{item.sr_no}</div>
                    <div className="px-1">
                      <select
                        value={item.box_no}
                        onChange={e => updateInvoiceItem(idx, 'box_no', e.target.value)}
                        className="w-full bg-transparent focus:outline-none text-xs text-center font-bold text-navy cursor-pointer"
                      >
                        {Array.from({ length: Math.max(1, parseInt(form.no_of_pieces) || 1) }, (_, i) => i + 1).map(boxNum => (
                          <option key={boxNum} value={String(boxNum)}>
                            {boxNum}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="px-1 relative">
                      <input
                        type="text"
                        placeholder="Item description"
                        value={item.description}
                        ref={el => invoiceDescRefs.current[idx] = el}
                        onChange={e => {
                          updateInvoiceItem(idx, 'description', e.target.value)
                          setActiveItemSuggestionIndex(idx)
                          setItemSuggestionHighlight(-1)
                        }}
                        onKeyDown={e => {
                          const matches = getMatchingProducts(item.description)
                          if (activeItemSuggestionIndex !== idx || matches.length === 0) {
                            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                              const m2 = getMatchingProducts(item.description)
                              if (m2.length > 0) {
                                e.preventDefault()
                                setActiveItemSuggestionIndex(idx)
                                setItemSuggestionHighlight(0)
                              }
                            }
                            return
                          }
                          switch (e.key) {
                            case 'ArrowDown':
                              e.preventDefault()
                              setItemSuggestionHighlight(prev => {
                                const next = prev < matches.length - 1 ? prev + 1 : 0
                                setTimeout(() => { if (itemSuggestionRefs.current[next]) itemSuggestionRefs.current[next].scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, 0)
                                return next
                              })
                              break
                            case 'ArrowUp':
                              e.preventDefault()
                              setItemSuggestionHighlight(prev => {
                                const next = prev > 0 ? prev - 1 : matches.length - 1
                                setTimeout(() => { if (itemSuggestionRefs.current[next]) itemSuggestionRefs.current[next].scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, 0)
                                return next
                              })
                              break
                            case 'Enter':
                              e.preventDefault()
                              if (itemSuggestionHighlight >= 0 && itemSuggestionHighlight < matches.length) {
                                selectProductForItem(idx, matches[itemSuggestionHighlight])
                                setItemSuggestionHighlight(-1)
                              }
                              break
                            case 'Escape':
                              e.preventDefault()
                              setActiveItemSuggestionIndex(null)
                              setItemSuggestionHighlight(-1)
                              break
                          }
                        }}
                        className="w-full bg-transparent focus:outline-none text-[13px] text-navy font-medium"
                      />

                      {/* Product Autocomplete Dropdown (only auto-fills description & HSN code) */}
                      {activeItemSuggestionIndex === idx && getMatchingProducts(item.description).length > 0 && (
                        <div
                          ref={itemSuggestionsRef}
                          className="absolute left-0 top-full mt-1 w-[280px] bg-surface border border-border rounded-xl shadow-2xl z-50 max-h-56 overflow-y-auto divide-y divide-border animate-fade-in text-left"
                        >
                          <div className="px-3 py-1.5 bg-primary/10 text-[10px] font-extrabold text-primary uppercase tracking-wider flex items-center justify-between sticky top-0 backdrop-blur-xs">
                            <span>Suggested Products ({getMatchingProducts(item.description).length})</span>
                          </div>
                          {getMatchingProducts(item.description).map((p, sIdx) => (
                            <div
                              key={p.id}
                              ref={el => itemSuggestionRefs.current[sIdx] = el}
                              onMouseDown={(e) => {
                                e.preventDefault()
                                selectProductForItem(idx, p)
                                setItemSuggestionHighlight(-1)
                              }}
                              onMouseEnter={() => setItemSuggestionHighlight(sIdx)}
                              className={`px-3 py-2 cursor-pointer transition-colors ${
                                sIdx === itemSuggestionHighlight ? 'bg-primary/10' : 'hover:bg-surface-alt'
                              }`}
                            >
                              <div className="font-extrabold text-[12px] text-navy leading-snug">
                                {p.name}
                              </div>
                              <div className="flex items-center gap-2 mt-0.5 text-[11px]">
                                <span className="font-bold text-primary text-[11px] bg-primary/5 px-1.5 py-0.2 rounded border border-primary/20">
                                  HSN: {p.hs_code}
                                </span>
                                {p.country && p.country !== 'ALL' && (
                                  <span className="text-[9px] uppercase font-bold text-text-tertiary px-1 rounded bg-surface-alt border border-border-light">
                                    {p.country}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="px-1">
                      <input type="text" placeholder="" value={item.hs_code} onChange={e => updateInvoiceItem(idx, 'hs_code', e.target.value)}
                        tabIndex={item.hs_code ? -1 : 0}
                        className="w-full bg-transparent focus:outline-none text-xs text-center text-text-primary" />
                    </div>
                    <div className="px-1">
                      <select
                        data-invoice-unit={idx}
                        value={item.unit_type || 'PCS'}
                        onChange={e => updateInvoiceItem(idx, 'unit_type', e.target.value)}
                        className="w-full bg-transparent focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white focus:border-primary text-xs font-semibold cursor-pointer text-text-primary border border-transparent rounded px-1 transition-all"
                      >
                        <option value="">Select...</option>
                        <option value="Pkt">Pkt</option>
                        <option value="Pc">Pc</option>
                        <option value="PCS">PCS</option>
                        <option value="Nos">Nos</option>
                        <option value="Bottle">Bottle</option>
                        <option value="Pair">Pair</option>
                        <option value="Strip">Strip</option>
                        <option value="Dozen">Dozen</option>
                        <option value="Gross">Gross</option>
                        <option value="Sets">Sets</option>
                        <option value="Box">Box</option>
                        <option value="KG">KG</option>
                        <option value="Gram">Gram</option>
                        <option value="Container">Container</option>
                        <option value="Carats">Carats</option>
                      </select>
                    </div>
                    <div className="px-1">
                      <input type="number" placeholder="" value={item.quantity} onChange={e => updateInvoiceItem(idx, 'quantity', e.target.value)}
                        className="w-full bg-transparent focus:outline-none text-xs text-center font-bold text-navy" />
                    </div>
                    <div className="px-1">
                      <input type="text" placeholder="00" value={item.unit_weight} onChange={e => updateInvoiceItem(idx, 'unit_weight', e.target.value)}
                        className="w-full bg-transparent focus:outline-none text-xs text-right text-text-primary" />
                    </div>
                    <div className="px-1">
                      <input type="number" step="0.01" placeholder="" value={item.cost} onChange={e => updateInvoiceItem(idx, 'cost', e.target.value)}
                        className="w-full bg-transparent focus:outline-none text-xs text-right text-text-primary" />
                    </div>
                    <div className="px-1">
                      <input type="number" step="0.01" placeholder="" value={item.unit_rates} onChange={e => updateInvoiceItem(idx, 'unit_rates', e.target.value)}
                        className="w-full bg-transparent focus:outline-none text-xs text-right text-text-primary"
                        onKeyDown={e => {
                          if (e.key === 'Tab' && !e.shiftKey && idx === invoiceItems.length - 1) {
                            e.preventDefault()
                            addInvoiceItem()
                            setTimeout(() => {
                              const newRef = invoiceDescRefs.current[idx + 1]
                              if (newRef) newRef.focus()
                            }, 50)
                          }
                        }}
                      />
                    </div>
                    <div className="px-1">
                      <input type="number" step="0.01" placeholder="" readOnly tabIndex={-1} value={item.amount}
                        className="w-full bg-transparent focus:outline-none text-xs text-right font-extrabold text-primary cursor-default"
                      />
                    </div>
                    <div className="px-1 text-center">
                      <button type="button" onClick={() => removeInvoiceItem(idx)}
                        className="text-danger/70 hover:text-danger transition-colors cursor-pointer p-1" title="Remove">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                {/* Totals Row */}
                <div className="grid grid-cols-[40px_45px_1fr_95px_70px_65px_80px_70px_80px_85px_45px] border-t-2 border-border bg-surface-alt text-[11px] font-extrabold items-center py-2">
                  <div className="col-span-5"></div>
                  <div className="px-1.5 py-1 text-right text-navy uppercase tracking-wider">Total Wt</div>
                  <div className="px-1.5 py-1 text-right text-navy">{invoiceTotalWeight.toFixed(2)}</div>
                  <div className="col-span-2 px-1.5 py-1 text-right text-navy uppercase tracking-wider">Total Amount</div>
                  <div className="px-1.5 py-1 text-right text-primary text-xs font-bold">{invoiceTotalAmount.toFixed(2)}</div>
                  <div></div>
                </div>
              </div>

              {/* Add Item Button */}
              <button
                type="button"
                onClick={addInvoiceItem}
                className="mt-3 flex items-center gap-1.5 px-4 py-2 rounded-xl bg-surface-alt hover:bg-surface-hover border border-border text-navy text-xs font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                ADD ITEM
              </button>
            </div>
          )}
        </div>
        </fieldset>

        {/* ── Bottom Push Error Banner ── */}
        {pushError && (
          <div className="p-4 bg-red-50 border-2 border-red-400 rounded-xl flex items-start justify-between gap-3 animate-fade-in">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 bg-red-100 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5">
                <Shield className="w-4 h-4 text-red-600" />
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-red-900">Vendor API Push Failed</h4>
                <p className="text-xs mt-1 font-medium text-red-700 leading-relaxed">{pushError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPushError(null)}
              className="text-red-400 hover:text-red-600 text-lg font-bold flex-shrink-0 leading-none cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {/* ── Footer Submit Bar ── */}
        <div className="bg-surface rounded-2xl border border-border p-4 shadow-xs flex items-center justify-between flex-wrap gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="px-4 py-2.5 rounded-xl border border-border bg-surface text-xs font-semibold text-text-secondary hover:bg-surface-hover transition-colors cursor-pointer"
          >
            {isLocked ? 'Back to Details' : 'Cancel'}
          </button>

          <div className="flex items-center gap-3">
            {isLocked ? (
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={handleSaveBillingLocked}
                  disabled={savingDraft || submitting}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  title="Save customer assignment & billing details to local and remote database"
                >
                  {savingDraft ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Saving & Syncing...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      {allowPostPushEdit ? 'Save Customer & Billing' : 'Save Customer Changes'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleBack}
                  className="px-4 py-2.5 rounded-xl border border-border bg-surface hover:bg-surface-hover text-navy text-xs font-bold transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to Details
                </button>
                <Link
                  to={`/bookings/${editId}`}
                  className="px-4 py-2.5 rounded-xl border border-border bg-surface hover:bg-surface-hover text-navy text-xs font-bold transition-colors flex items-center gap-2"
                >
                  <Eye className="w-4 h-4" />
                  View Tracking Details
                </Link>
                <Link
                  to="/bookings"
                  className="px-4 py-2.5 rounded-xl bg-navy hover:bg-navy-light text-white text-xs font-bold shadow-xs transition-colors flex items-center gap-2"
                >
                  All Bookings
                </Link>
              </div>
            ) : (
              <>
                {/* SAVE DRAFT / UPDATE */}
                <button
                  type="button"
                  onClick={handleSaveBooking}
                  disabled={savingDraft || submitting}
                  className="px-5 py-2.5 rounded-xl border border-border bg-surface hover:bg-surface-hover text-navy text-xs font-bold transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {savingDraft ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      {editId ? 'Save Changes' : 'Save Booking'}
                    </>
                  )}
                </button>

                {/* PUSH TO API - tabIndex={-1} and type="button" prevents Tab key and Enter key from triggering direct push */}
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={handleSubmit}
                  disabled={submitting || savingDraft}
                  className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white text-xs font-bold shadow-xs transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  title="Push to Vendor API"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Pushing to API...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      Push to API
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </form>
    </div>
  )
}

// ── Shared Helper Components ──

function RedBadge({ title, icon: Icon }) {
  return (
    <div className="flex items-center gap-2.5 mb-3.5">
      <div className="w-7 h-7 bg-navy/5 rounded-lg flex items-center justify-center text-navy flex-shrink-0">
        {Icon ? <Icon className="w-4 h-4" /> : <Package className="w-4 h-4" />}
      </div>
      <h3 className="text-sm font-bold text-navy tracking-tight">
        {title}
      </h3>
    </div>
  )
}

function CompactField({ label, required, children, className = '', highlight = false }) {
  return (
    <div
      className={`relative border ${
        highlight
          ? 'border-danger ring-2 ring-danger/10'
          : 'border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/10 focus-within:z-30'
      } rounded-xl bg-surface px-3.5 py-2.5 transition-all ${className}`}
    >
      <label className="absolute -top-2.5 left-3 px-1 bg-surface text-[10px] font-bold text-text-secondary uppercase tracking-wider whitespace-nowrap z-10">
        {label} {required && <span className="text-danger">*</span>}
      </label>
      <div className="pt-1">{children}</div>
    </div>
  )
}
