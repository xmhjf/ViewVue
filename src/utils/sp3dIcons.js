/**
 * SmartPlant 3D Workspace Explorer SVG Icon Set & Type Mapping
 *
 * Mirrors the icon keys and visual language of YW.S3DPlus.Core/Resources/SystemIcons/*.ico
 * (RootSystem, CPAreaSystem, CPUnitSystem, CPGenericFolder, CPElectricalSystem,
 * CPMachinerySystem, CPSmartEquipment, CPPipingSystem, CPPipelineSystem, CPMPipeRun,
 * CPStructuralSystem, CSPSMemberSystemLinear, CSPSFooting, CSPSHandrail, CHgrPipeSupport, etc.)
 * in crisp, retina-sharp inline SVGs that work seamlessly on both dark and light themes.
 */

const FOLDER_BASE = `<path d="M1.5 4.2A1.2 1.2 0 012.7 3h3.6l1.3 1.4h5.7a1.2 1.2 0 011.2 1.2v6.7a1.2 1.2 0 01-1.2 1.2H2.7a1.2 1.2 0 01-1.2-1.2V4.2z" fill="#f5c84c" stroke="#b88414" stroke-width="1"/>`;

const ICONS = {
  // RootSystem.ico — Plant root folder with green/blue globe-root badge
  RootSystem: `${FOLDER_BASE}<path d="M2.2 5.4h11.6" stroke="#fde68a" stroke-width="0.8"/><rect x="8.2" y="7.4" width="6.2" height="5.8" rx="1.2" fill="#0ea5e9" stroke="#0369a1" stroke-width="0.9"/><path d="M10 9.4h2.6M11.3 8.5v3.4" stroke="#fff" stroke-width="1.1" stroke-linecap="round"/>`,

  // CPAreaSystem.ico — Area folder with red-bordered zone plate
  CPAreaSystem: `${FOLDER_BASE}<rect x="7.8" y="7.2" width="6.6" height="6" rx="1" fill="#ffffff" stroke="#dc2626" stroke-width="1.2"/><path d="M9.3 11.7l3.6-3.2" stroke="#dc2626" stroke-width="1.2" stroke-linecap="round"/>`,

  // CPUnitSystem.ico — Unit folder with industrial plant silhouette
  CPUnitSystem: `${FOLDER_BASE}<path d="M4.2 12.6V8.6l2.4 1.5V8.6l2.4 1.5V6.6h2.2v6H4.2z" fill="#1e293b"/><rect x="10.2" y="5.6" width="1.2" height="1.4" fill="#1e293b"/>`,

  // CPGenericFolder.ico — SP3D tilted yellow folder with lined sheet
  CPGenericFolder: `<path d="M2 5.2L6.2 2.4l7.6 3.1-4.1 8L2 10.4V5.2z" fill="#fef08a" stroke="#ca8a04" stroke-width="1" stroke-linejoin="round"/><path d="M5.4 4.8l5.2 2.1M4.5 6.8l5.2 2.1M3.8 8.8l4.4 1.8" stroke="#60a5fa" stroke-width="0.9" stroke-linecap="round"/>`,

  // CPElectricalSystem.ico — Electrical folder with lightning bolt
  CPElectricalSystem: `${FOLDER_BASE}<path d="M11.5 5.4L8.3 9.7h2.4l-1.1 3.8 3.6-4.7h-2.4l.7-3.4z" fill="#fde047" stroke="#a16207" stroke-width="0.85" stroke-linejoin="round"/>`,

  // CPConduitSystem.ico / CPRteConduitRun.ico
  CPConduitSystem: `<path d="M3 13V6.8A2.8 2.8 0 015.8 4H13" fill="none" stroke="#f59e0b" stroke-width="2.6" stroke-linecap="round"/><path d="M3 13V6.8A2.8 2.8 0 015.8 4H13" fill="none" stroke="#fef3c7" stroke-width="0.8" stroke-linecap="round"/>`,

  // CPCableway.ico / CCableTrayRunSIO.ico
  CPCableway: `<path d="M2.5 5h11M2.5 11h11" stroke="#a78bfa" stroke-width="1.8" stroke-linecap="round"/><path d="M4.8 5v6M8 5v6M11.2 5v6" stroke="#c4b5fd" stroke-width="1.2"/>`,

  // CPMachinerySystem.ico — Equipment system folder with blue pump/gear badge
  CPMachinerySystem: `${FOLDER_BASE}<circle cx="10.8" cy="10.2" r="3.2" fill="#0284c7" stroke="#0c4a6e" stroke-width="0.9"/><circle cx="10.8" cy="10.2" r="1.2" fill="#e0f2fe"/><path d="M10.8 6.4v1.1M10.8 12.9V14M7 10.2h1.1M13.5 10.2h1.1" stroke="#0c4a6e" stroke-width="1.1" stroke-linecap="round"/>`,

  // CPSmartEquipment.ico — Iconic SP3D cyan horizontal vessel on saddles
  CPSmartEquipment: `<rect x="2.5" y="5" width="11" height="6.2" rx="3.1" fill="#22d3ee" stroke="#0e7490" stroke-width="1.1"/><path d="M4.8 6.8h6.4" stroke="#cffafe" stroke-width="1.1" stroke-linecap="round"/><path d="M4.8 11.2v2.4M11.2 11.2v2.4M3.5 13.6h9" stroke="#0f766e" stroke-width="1.2" stroke-linecap="round"/>`,

  // CPEquipmentComponent.ico — Sub-equipment cylinder/tank
  CPEquipmentComponent: `<rect x="4" y="3.2" width="8" height="9.8" rx="2" fill="#2dd4bf" stroke="#0f766e" stroke-width="1.1"/><path d="M4 6h8M4 10.2h8" stroke="#0f766e" stroke-width="0.9"/>`,

  // CSPSEquipFoundation.ico — Equipment foundation port / pedestal
  CSPSEquipFoundation: `<path d="M3 13.2h10v-2.6H3v2.6z" fill="#94a3b8" stroke="#475569" stroke-width="1"/><path d="M5 10.6V6.2h6v4.4" fill="#cbd5e1" stroke="#475569" stroke-width="1"/><path d="M6.5 4.2v2M9.5 4.2v2" stroke="#38bdf8" stroke-width="1.2" stroke-linecap="round"/>`,

  // CPDuctingSystem.ico / CPDuctRun.ico — HVAC ducting
  CPDuctingSystem: `${FOLDER_BASE}<rect x="7.4" y="7.4" width="7" height="5.6" rx="0.8" fill="#38bdf8" stroke="#0369a1" stroke-width="1"/><path d="M7.4 7.4l7 5.6M14.4 7.4l-7 5.6" stroke="#e0f2fe" stroke-width="0.85"/>`,

  // CPPipingSystem.ico — Process piping system folder with blue pipe header
  CPPipingSystem: `${FOLDER_BASE}<path d="M4.2 8.2h9.2M8.8 8.2v4.6" stroke="#1d4ed8" stroke-width="2.4" stroke-linecap="round"/><path d="M4.2 8.2h9.2M8.8 8.2v4.6" stroke="#93c5fd" stroke-width="0.8" stroke-linecap="round"/>`,

  // CPPipelineSystem.ico — Pipeline folder with green/teal U-bend pipe loop
  CPPipelineSystem: `${FOLDER_BASE}<path d="M5.2 6.8v4.2a2.6 2.6 0 005.2 0V6.8" fill="none" stroke="#0d9488" stroke-width="2.3" stroke-linecap="round"/><path d="M5.2 6.8v4.2a2.6 2.6 0 005.2 0V6.8" fill="none" stroke="#99f6e4" stroke-width="0.8" stroke-linecap="round"/>`,

  // CPMPipeRun.ico — L-shaped pipe run with flanged ends
  CPMPipeRun: `<path d="M3.5 12.2V6.8A2.3 2.3 0 015.8 4.5h6.7" fill="none" stroke="#38bdf8" stroke-width="2.6" stroke-linecap="round"/><path d="M2 12.2h3M12.5 3v3" stroke="#0284c7" stroke-width="1.4" stroke-linecap="round"/>`,

  // CPipeRunSIO.ico — Straight pipe segment
  CPipeRunSIO: `<rect x="2" y="5.6" width="12" height="4.8" rx="1.2" fill="#38bdf8" stroke="#0369a1" stroke-width="1"/><path d="M3.2 7.2h9.6" stroke="#e0f2fe" stroke-width="1" stroke-linecap="round"/>`,

  // PipingComponent (Valve / Flange / Fitting)
  PipingComponent: `<path d="M2.5 5l5.5 3-5.5 3V5zm11 0L8 8l5.5 3V5z" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1" stroke-linejoin="round"/><path d="M8 8V4.2M5.8 4.2h4.4" stroke="#93c5fd" stroke-width="1.2" stroke-linecap="round"/>`,

  // PipeInstrument (ISA instrument bubble)
  PipeInstrument: `<circle cx="8" cy="6.2" r="4.2" fill="#34d399" stroke="#047857" stroke-width="1.1"/><path d="M5.2 6.2h5.6M8 10.4V14" stroke="#065f46" stroke-width="1.2" stroke-linecap="round"/>`,

  // PipeNozzle / CableNozzle
  PipeNozzle: `<path d="M3 8h7.5" stroke="#22d3ee" stroke-width="3" stroke-linecap="butt"/><path d="M11 4.2v7.6M3 5.5v5" stroke="#0891b2" stroke-width="1.6" stroke-linecap="round"/>`,

  // Implied piping items (Weld / Gasket / BoltSet)
  ImpliedItem: `<circle cx="8" cy="8" r="2.8" fill="#fb923c" stroke="#c2410c" stroke-width="1.1"/>`,

  // CPStructuralSystem.ico — Structural folder with steel I-beam cross-section
  CPStructuralSystem: `${FOLDER_BASE}<path d="M7.2 6.8h6.4v1.4h-2.3v3.4h2.3V13H7.2v-1.4h2.3V8.2H7.2V6.8z" fill="#64748b" stroke="#1e293b" stroke-width="0.9" stroke-linejoin="round"/>`,

  // CSPSMemberSystemLinear.ico — Steel I-beam profile
  CSPSMemberSystemLinear: `<path d="M3 3h10v2.2H9.2v5.6H13V13H3v-2.2h3.8V5.2H3V3z" fill="#94a3b8" stroke="#334155" stroke-width="1.1" stroke-linejoin="round"/>`,

  // CSPSMemberPartPrismatic.ico — Prismatic beam part
  CSPSMemberPartPrismatic: `<path d="M2.5 10.5L10.5 2.5l3 3-8 8-3-3z" fill="#cbd5e1" stroke="#475569" stroke-width="1.1" stroke-linejoin="round"/><path d="M4.8 11.2l6.4-6.4" stroke="#64748b" stroke-width="1"/>`,

  // CSPSFrameConnection.ico — Structural assembly connection / gusset
  CSPSFrameConnection: `<path d="M3 3v10h10V9.5H6.5V3H3z" fill="#f97316" stroke="#9a3412" stroke-width="1" stroke-linejoin="round"/><circle cx="4.8" cy="11.2" r="0.9" fill="#fff"/><circle cx="9.8" cy="11.2" r="0.9" fill="#fff"/>`,

  // CSPSFooting.ico — Stepped concrete footing
  CSPSFooting: `<path d="M2 13.5h12v-3H2v3z" fill="#94a3b8" stroke="#475569" stroke-width="1"/><path d="M4.5 10.5V5.5h7v5" fill="#cbd5e1" stroke="#475569" stroke-width="1"/>`,

  // CSPSHandrail.ico — Safety handrail
  CSPSHandrail: `<path d="M2.2 4.8h11.6M2.2 8.6h11.6M3.8 4.8V13M8 4.8V13M12.2 4.8V13" stroke="#facc15" stroke-width="1.4" stroke-linecap="round"/>`,

  // CSPSStair.ico — Stair
  CSPSStair: `<path d="M2.5 13h3v-2.8h3V7.4h3V4.6h2.2" fill="none" stroke="#94a3b8" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,

  // CSPSLadder.ico — Ladder
  CSPSLadder: `<path d="M5 2.5v11M11 2.5v11M5 5h6M5 8h6M5 11h6" stroke="#facc15" stroke-width="1.4" stroke-linecap="round"/>`,

  // CSPSSlabEntity.ico — Slab / Custom Plate
  CSPSSlabEntity: `<path d="M2 9.2l6-3.4 6 3.4-6 3.4-6-3.4z" fill="#94a3b8" stroke="#475569" stroke-width="1" stroke-linejoin="round"/><path d="M2 9.2v2l6 3.4 6-3.4v-2" fill="none" stroke="#475569" stroke-width="1"/>`,

  // SPSWallSystem.ico — Wall
  SPSWallSystem: `<rect x="2.5" y="4" width="11" height="8" rx="0.8" fill="#cbd5e1" stroke="#475569" stroke-width="1"/><path d="M2.5 8h11M6.5 4v4M10 8v4" stroke="#64748b" stroke-width="0.9"/>`,

  // CHgrPipeSupport.ico — Hanger / Pipe Support
  CHgrPipeSupport: `<path d="M8 2.2v4.6M4.8 10a3.2 3.2 0 106.4 0 3.2 3.2 0 00-6.4 0z" fill="none" stroke="#facc15" stroke-width="1.6"/><path d="M3 13.4h10" stroke="#eab308" stroke-width="1.5" stroke-linecap="round"/>`,

  // CHgrStdComponent.ico — Standard support component
  CHgrStdComponent: `<rect x="4" y="4" width="8" height="8" rx="1.6" fill="#fde047" stroke="#a16207" stroke-width="1.1"/><circle cx="8" cy="8" r="1.8" fill="#a16207"/>`,

  // Fireproofing
  FireProofing: `<rect x="4" y="2.8" width="8" height="10.4" rx="1.5" fill="#fb923c" stroke="#9a3412" stroke-width="1.1"/><path d="M6.2 5.4h3.6v5.2H6.2z" fill="#fed7aa"/>`,

  // CDesignSolid.ico — Generic 3D solid part fallback
  CDesignSolid: `<path d="M8 2.4l5.2 2.9v5.4L8 13.6l-5.2-2.9V5.3L8 2.4z" fill="#64748b" stroke="#cbd5e1" stroke-width="0.95" stroke-linejoin="round"/><path d="M8 8l5.2-2.7M8 8v5.6M8 8L2.8 5.3" stroke="#e2e8f0" stroke-width="0.85"/>`,
};

/**
 * Resolve SmartPlant 3D XML element tag -> s3dplus SystemIcons key.
 */
export function resolveSp3dIconKey(type, isSystem = false) {
  switch (type) {
    case 'P3DPlantRoot': return 'RootSystem';
    case 'P3DAreaSystem': return 'CPAreaSystem';
    case 'P3DUnitSystem': return 'CPUnitSystem';
    case 'P3DGenericSystem': return 'CPGenericFolder';
    case 'P3DElectricalSystem': return 'CPElectricalSystem';
    case 'P3DConduitSystem':
    case 'P3DConduitRun': return 'CPConduitSystem';
    case 'P3DCablewaySystem':
    case 'P3DCablewayRun':
    case 'P3DCableRun': return 'CPCableway';
    case 'P3DMachinerySystem': return 'CPMachinerySystem';
    case 'P3DEquipment': return 'CPSmartEquipment';
    case 'P3DEquipmentComponent': return 'CPEquipmentComponent';
    case 'P3DEquipmentFoundationPort': return 'CSPSEquipFoundation';
    case 'P3DDuctingSystem':
    case 'P3DDuctRun': return 'CPDuctingSystem';
    case 'P3DPipingSystem': return 'CPPipingSystem';
    case 'P3DPipelineSystem': return 'CPPipelineSystem';
    case 'P3DPipeRun': return 'CPMPipeRun';
    case 'P3DPipe': return 'CPipeRunSIO';
    case 'P3DPipingComponent': return 'PipingComponent';
    case 'P3DPipeInstrument': return 'PipeInstrument';
    case 'P3DPipeNozzle':
    case 'P3DCableNozzle': return 'PipeNozzle';
    case 'P3DWeld':
    case 'P3DPipeGasket':
    case 'P3DPipeBoltSet': return 'ImpliedItem';
    case 'P3DStructuralSystem': return 'CPStructuralSystem';
    case 'P3DMemberSystemLinear': return 'CSPSMemberSystemLinear';
    case 'P3DMemberPartPrismatic':
    case 'P3DMemberPartCurve':
    case 'P3DDesignedMember': return 'CSPSMemberPartPrismatic';
    case 'P3DStructAssemblyConnection': return 'CSPSFrameConnection';
    case 'P3DFooting':
    case 'P3DFootingComponent': return 'CSPSFooting';
    case 'P3DHandrail': return 'CSPSHandrail';
    case 'P3DStair': return 'CSPSStair';
    case 'P3DLadder': return 'CSPSLadder';
    case 'P3DSlab':
    case 'P3DCustomPlatePart': return 'CSPSSlabEntity';
    case 'P3DWall': return 'SPSWallSystem';
    case 'P3DFireProofing': return 'FireProofing';
    case 'P3DHangerDesignSupport':
    case 'P3DHangerPipeSupport':
    case 'P3DHangerCombinedSupport': return 'CHgrPipeSupport';
    case 'P3DHangerLogicalComponent':
    case 'P3DHangerComponent': return 'CHgrStdComponent';
    default:
      return isSystem ? 'CPGenericFolder' : 'CDesignSolid';
  }
}

/**
 * Render a crisp 16x16 inline SVG icon matching s3dplus SystemIcons for a given SP3D XML node type.
 */
export function getSp3dIconHtml(type, isSystem = false) {
  const key = resolveSp3dIconKey(type, isSystem);
  const svgBody = ICONS[key] || ICONS.CDesignSolid;
  const label = (type || key).replace(/^P3D/, '');
  return `<svg class="tree-icon sp3d-ico" viewBox="0 0 16 16" aria-hidden="true"><title>${label}</title>${svgBody}</svg>`;
}
