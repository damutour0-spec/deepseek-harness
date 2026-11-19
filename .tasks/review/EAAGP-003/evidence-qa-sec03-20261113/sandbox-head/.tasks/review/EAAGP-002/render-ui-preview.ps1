# Render a static DESIGN-E0 preview using the console's current navigation and visual frame.
# All object names and state values below are synthetic; this does not contact the running app.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Out = Join-Path $Root 'ui-preview.png'
$W = 2500
$H = 2200
$Bg = '#f4f2ed'
$Ink = '#171918'
$Muted = '#737974'
$Line = '#e1e2de'
$Card = '#ffffff'
$Side = '#111412'
$Teal = '#176e68'
$TealPale = '#e6f1ef'
$Green = '#147a64'
$GreenPale = '#e9f5f0'
$Amber = '#9a6500'
$AmberPale = '#fff4dd'
$Red = '#b42336'
$RedPale = '#fff0f1'
$Blue = '#315f87'
$BluePale = '#edf3f8'
$Image = [System.Drawing.Bitmap]::new($W, $H)
$G = [System.Drawing.Graphics]::FromImage($Image)
$G.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$G.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$G.Clear([System.Drawing.ColorTranslator]::FromHtml($Bg))

function Draw-Text([int]$X, [int]$Y, [string]$Value, [int]$Size = 16, [string]$Color = $script:Ink, [bool]$Bold = $false, [bool]$Mono = $false) {
  $FontName = if ($Mono) { 'Consolas' } else { 'Microsoft YaHei UI' }
  $Style = if ($Bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
  $Font = [System.Drawing.Font]::new($FontName, [single]$Size, $Style, [System.Drawing.GraphicsUnit]::Pixel)
  $Brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($Color))
  $script:G.DrawString($Value, $Font, $Brush, [single]$X, [single]$Y)
  $Brush.Dispose(); $Font.Dispose()
}
function Draw-Box([int]$X, [int]$Y, [int]$Width, [int]$Height, [string]$Fill = $script:Card, [string]$Stroke = $script:Line) {
  $Rect = [System.Drawing.Rectangle]::new($X, $Y, $Width, $Height)
  $Brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($Fill))
  $Pen = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml($Stroke), 1)
  $script:G.FillRectangle($Brush, $Rect); $script:G.DrawRectangle($Pen, $Rect)
  $Brush.Dispose(); $Pen.Dispose()
}
function Draw-Line([int]$X1, [int]$Y1, [int]$X2, [int]$Y2, [string]$Color = $script:Line, [single]$Width = 1) {
  $Pen = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml($Color), $Width)
  $script:G.DrawLine($Pen, $X1, $Y1, $X2, $Y2); $Pen.Dispose()
}
function Draw-Chip([int]$X, [int]$Y, [string]$Label, [string]$Tone = 'green') {
  $Fill = $script:GreenPale; $Color = $script:Green
  if ($Tone -eq 'amber') { $Fill = $script:AmberPale; $Color = $script:Amber }
  if ($Tone -eq 'red') { $Fill = $script:RedPale; $Color = $script:Red }
  if ($Tone -eq 'blue') { $Fill = $script:BluePale; $Color = $script:Blue }
  Draw-Box $X $Y 126 24 $Fill $Fill
  Draw-Text ($X + 8) ($Y + 4) $Label 13 $Color $true
}
function Draw-Button([int]$X, [int]$Y, [int]$Width, [string]$Label, [bool]$Primary = $false, [bool]$Disabled = $false) {
  $Fill = '#ffffff'; $Stroke = $script:Line; $Color = $script:Ink
  if ($Primary) { $Fill = $script:Side; $Stroke = $script:Side; $Color = '#ffffff' }
  if ($Disabled) { $Fill = '#f0f0ed'; $Stroke = '#e6e6e1'; $Color = '#989c98' }
  Draw-Box $X $Y $Width 28 $Fill $Stroke
  Draw-Text ($X + 10) ($Y + 6) $Label 13 $Color $true
}
function Draw-Metric([int]$X, [int]$Y, [int]$Width, [string]$Label, [string]$Value, [string]$Note = '') {
  Draw-Box $X $Y $Width 50 '#ffffff' $script:Line
  Draw-Text ($X + 12) ($Y + 6) $Label 12 $script:Muted
  Draw-Text ($X + 12) ($Y + 23) $Value 16 $script:Ink $true
}
function Draw-Screen([int]$X, [int]$Y, [string]$Active, [string]$Title, [string]$Eyebrow, [string]$Desc, [int]$Number) {
  $CardW = 1184; $CardH = 494
  Draw-Box $X $Y $CardW $CardH '#ffffff' '#d9dbd6'
  # Existing app header and persistent navigation rails.
  Draw-Box ($X + 1) ($Y + 1) ($CardW - 2) 33 '#ffffff' '#ffffff'
  Draw-Box ($X + 1) ($Y + 34) 62 ($CardH - 35) $Side $Side
  Draw-Box ($X + 63) ($Y + 34) 158 ($CardH - 35) '#fbfaf7' '#f0efeb'
  Draw-Text ($X + 15) ($Y + 8) 'A/' 16 $Teal $true
  Draw-Text ($X + 34) ($Y + 8) 'Agent 平台' 13 $Ink $true
  Draw-Text ($X + 235) ($Y + 9) '企业资产与治理控制面   方案 v3.1' 12 $Ink $true
  Draw-Text ($X + 865) ($Y + 9) '⌕  搜索已接入页面' 11 $Muted
  Draw-Text ($X + 9) ($Y + 60) '总览' 11 '#d8dedb'
  Draw-Text ($X + 8) ($Y + 88) '资产中心' 11 '#d8dedb'
  Draw-Text ($X + 8) ($Y + 116) '知识与上下文' 10 '#d8dedb'
  Draw-Box ($X + 5) ($Y + 139) 53 30 '#202724' '#202724'
  Draw-Text ($X + 7) ($Y + 147) '任务发布' 10 '#ffffff' $true
  Draw-Text ($X + 8) ($Y + 179) '运行中心' 11 '#d8dedb'
  Draw-Text ($X + 75) ($Y + 51) '任务、岗位与发布' 13 $Ink $true
  Draw-Text ($X + 75) ($Y + 69) 'TASK, ROLE & RELEASE' 9 $Muted
  $Nav = @('RoleDefinition', '岗位包工作台', 'BuildArtifact', 'PackageRelease', '发布审批', '统一部署中心')
  $NavY = $Y + 96
  foreach ($Item in $Nav) {
    if ($Item -eq $Active) { Draw-Box ($X + 69) $NavY 146 27 $TealPale $TealPale; Draw-Text ($X + 79) ($NavY + 6) $Item 11 $Teal $true }
    else { Draw-Text ($X + 80) ($NavY + 6) $Item 11 '#5b625e' }
    $NavY += 34
  }
  Draw-Text ($X + 236) ($Y + 49) $Eyebrow 9 $Muted
  Draw-Text ($X + 236) ($Y + 65) $Title 21 $Ink $true
  Draw-Text ($X + 236) ($Y + 91) $Desc 11 $Muted
  Draw-Chip ($X + 1032) ($Y + 52) 'DESIGN-E0' 'blue'
  Draw-Text ($X + 237) ($Y + 119) ("0$Number · 增量子功能稿 · 合成数据") 10 $Teal $true
  return [pscustomobject]@{ X = $X + 235; Y = $Y + 143; W = 925; Bottom = $Y + 479 }
}
function Draw-TableRow([int]$X, [int]$Y, [int]$Width, [string[]]$Cells, [bool]$Header = $false, [bool]$Selected = $false) {
  $Fill = if ($Header) { '#f3f4f1' } elseif ($Selected) { $script:TealPale } else { '#ffffff' }
  Draw-Box $X $Y $Width 28 $Fill $script:Line
  $Column = 0
  foreach ($Cell in $Cells) {
    $CellX = $X + 10 + $Column * [int]($Width / $Cells.Count)
    $Color = if ($Header) { $script:Muted } else { $script:Ink }
    $Size = if ($Header) { 10 } else { 11 }
    Draw-Text $CellX ($Y + 7) $Cell $Size $Color $Header ($Cell -match '^(role\.|rel\.|ba\.|sha256:|ast:|sec:)')
    $Column++
  }
}

# Header for the complete contact sheet.
Draw-Text 54 27 'EAAGP  /  岗位与发布中心' 34 $Ink $true
Draw-Text 56 69 '基于 localhost:7100 已跑通页面的细节增量稿 · 保留现有导航和组件骨架 · 静态预览，不代表实现' 16 $Muted
Draw-Chip 2050 39 '真实基线派生' 'blue'
Draw-Chip 2184 39 '新增接口未接入' 'amber'

# UI-01 RoleDefinition list + detail drawer.
$P = Draw-Screen 54 112 'RoleDefinition' 'RoleDefinition 岗位定义' 'ROLE DEFINITION' '保留真实列表；增加 revision 详情与结构化编辑器。' 1
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 '岗位定义' '28' 'GET /roles'
Draw-Metric ($x + 194) $y 190 '需更新' '03' '示例筛选'
Draw-Metric ($x + 388) $y 190 '冻结包' '29' '真实来源'
Draw-Button ($x + 642) ($y + 10) 128 '打开详情' $false
Draw-Button ($x + 778) ($y + 10) 140 '创建岗位' $true
Draw-TableRow $x ($y + 57) 565 @('岗位 / ID', 'revision', 'owner', '状态') $true
Draw-TableRow $x ($y + 85) 565 @('质量异常分析', 'rev 7', 'quality-team', 'ACTIVE') $false $true
Draw-TableRow $x ($y + 113) 565 @('role.quality…', 'digest: 3c…d9', '1.1.1', 'EDIT')
Draw-TableRow $x ($y + 141) 565 @('资产生产全链验收岗位', 'rev 3', 'platform', 'ACTIVE')
Draw-Box ($x + 578) ($y + 57) 342 190 '#ffffff' $Line
Draw-Text ($x + 590) ($y + 66) '详情 / 编辑（proposal）' 13 $Ink $true
Draw-Text ($x + 590) ($y + 91) 'ID  role.quality-anomaly_mvq9uf79' 10 $Ink $false $true
Draw-Text ($x + 590) ($y + 113) 'revision 7   If-Match: rev-7' 10 $Muted $false $true
Draw-Text ($x + 590) ($y + 138) '输入输出  ·  Workflow  ·  Runtime' 10 $Ink
Draw-Text ($x + 590) ($y + 158) 'Policies  ·  Context  ·  Quota  ·  Eval' 10 $Ink
Draw-Text ($x + 590) ($y + 183) 'AST 闭包：精确 AssetVersion / digest' 10 $Teal
Draw-Chip ($x + 590) ($y + 208) '无 latest 引用' 'green'
Draw-Chip ($x + 724) ($y + 208) '409 冲突保留' 'amber'

# UI-02 Workbench exact dependency selection and five-step lineage.
$P = Draw-Screen 1262 112 '岗位包工作台' '岗位包工作台' 'ROLE PACKAGE DELIVERY WORKBENCH' '保留现有五阶段和血缘栏；精确资产选择替换自由 JSON。' 2
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 170 'RoleDefinition' '28' '真实'
Draw-Metric ($x + 174) $y 170 'RolePackage' '29' '不可变'
Draw-Metric ($x + 348) $y 170 'Build / Release' '27 / 28' '真实'
Draw-Metric ($x + 522) $y 170 'Ready Assignment' '01' 'Observed'
$StageY = $y + 54
foreach ($pair in @(@('01 岗位', $TealPale), @('02 冻结', $TealPale), @('03 构建', '#ffffff'), @('04 发布', '#ffffff'), @('05 Assignment', '#ffffff'))) {
  $idx = [array]::IndexOf(@('01 岗位','02 冻结','03 构建','04 发布','05 Assignment'), $pair[0])
  Draw-Box ($x + $idx * 181) $StageY 176 30 $pair[1] $Line
  Draw-Text ($x + 10 + $idx * 181) ($StageY + 8) $pair[0] 10 $(if ($idx -lt 2) { $Teal } else { $Muted }) $true
}
Draw-Box $x ($y + 92) 610 155 '#ffffff' $Line
Draw-Text ($x + 12) ($y + 101) '02 / 冻结岗位包 · RoleDefinition rev 7' 13 $Ink $true
Draw-Text ($x + 12) ($y + 124) '资产闭包（仅精确版本）' 10 $Muted
Draw-TableRow ($x + 8) ($y + 145) 594 @('AssetVersion ID', 'digest', 'AST', '状态') $true
Draw-TableRow ($x + 8) ($y + 173) 594 @('av_tool_qms_01@4', 'sha256:91…f3', '未提供', '待确认')
Draw-TableRow ($x + 8) ($y + 201) 594 @('av_skill_quality@2', 'sha256:4c…71', '未提供', '待确认')
Draw-Box ($x + 620) ($y + 92) 300 155 '#f8faf8' $Line
Draw-Text ($x + 632) ($y + 102) 'LINEAGE & GUARDRAILS' 9 $Muted
Draw-Text ($x + 632) ($y + 123) 'Role → Package → Build → Release' 10 $Ink
Draw-Text ($x + 632) ($y + 146) 'C06_CONTRACT_INCOMPLETE' 10 $Red $true
Draw-Text ($x + 632) ($y + 168) '缺 snapshotId / ACL / Knowledge / compatibility' 8 $Muted
Draw-Text ($x + 632) ($y + 190) '当前 AST 不提供；不可推造 dependencyDigest' 9 $Muted
Draw-Button ($x + 626) ($y + 222) 140 '冻结新版本' $true $true
Draw-Button ($x + 776) ($y + 222) 140 '查看字段映射'

# UI-03 Build, manifest, deterministic digests, and final EvaluationRun.
$P = Draw-Screen 54 628 'BuildArtifact' 'BuildArtifact 构建中心' 'DETERMINISTIC PACKAGE COMPILER' '在现有构建记录/详情布局补 attempt、逐文件清单和最终评估绑定。' 3
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 '构建产物' '27' '不可变'
Draw-Metric ($x + 194) $y 190 'Runtime' 'DSH 0.2.x' '中心编译'
Draw-Metric ($x + 388) $y 190 '技术评估' 'PASS' '示例'
Draw-Button ($x + 780) ($y + 10) 138 '创建构建' $true
Draw-Box $x ($y + 56) 300 190 '#ffffff' $Line
Draw-Text ($x + 12) ($y + 65) 'BuildArtifact 列表' 13 $Ink $true
Draw-Text ($x + 12) ($y + 91) 'ba.1793596266963  ·  rc.3' 10 $Teal $true $true
Draw-Text ($x + 12) ($y + 119) 'ba.1793596429410  ·  rc.3' 10 $Muted $false $true
Draw-Text ($x + 12) ($y + 147) 'ba.1793596951213  ·  rc.3' 10 $Muted $false $true
Draw-Text ($x + 12) ($y + 186) 'Runtime  ·  compiler  ·  createdAt' 10 $Muted
Draw-Box ($x + 310) ($y + 56) 610 190 '#ffffff' $Line
Draw-Text ($x + 322) ($y + 65) 'DETAIL / ba.1793596266963' 12 $Ink $true $true
Draw-Text ($x + 322) ($y + 89) 'RolePackage  role.asset-production.mvyswos1@1.0.0' 10 $Muted $false $true
Draw-Text ($x + 322) ($y + 111) 'contentDigest  sha256:3a71…d9e4    manifestDigest  sha256:8c02…71af' 10 $Teal $false $true
Draw-Text ($x + 322) ($y + 137) '阶段：closure ✓  canonical manifest ✓  secret scan ✓  compile ✓' 10 $Green
Draw-TableRow ($x + 318) ($y + 161) 594 @('文件 path', 'size', 'objectDigest', '读取') $true
Draw-TableRow ($x + 318) ($y + 189) 594 @('runtime/entry.js', '31 KB', 'sha256:50…a0', 'verified')
Draw-Box $x ($y + 255) 920 78 '#f8faf8' $Line
Draw-Text ($x + 12) ($y + 263) '最终产物评估 / EvaluationRun eval_008' 12 $Ink $true
Draw-Text ($x + 12) ($y + 287) 'artifact + dataset + gate + runtime + baseline → evaluationBindingDigest' 10 $Ink $false $true
Draw-Text ($x + 12) ($y + 311) 'STALE 时显示 sourceId + expected/observed digest；非 PASS 禁用审批入口。' 10 $Amber

# UI-04 PackageRelease detail and state machine actions.
$P = Draw-Screen 1262 628 'PackageRelease' '发布中心' 'PACKAGE RELEASE CONTROL' '使用当前左列表 + 右详情；状态动作与审批/批次数据同一条血缘。' 4
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 'PackageRelease' '28' '真实记录'
Draw-Metric ($x + 194) $y 190 '当前状态' 'CANARY' '示例'
Draw-Metric ($x + 388) $y 190 'contentDigest' 'sha256:3a…d9e4' '绑定'
Draw-Button ($x + 780) ($y + 10) 138 '创建发布' $true
Draw-Box $x ($y + 56) 245 277 '#ffffff' $Line
Draw-Text ($x + 12) ($y + 65) '发布记录  28' 12 $Ink $true
Draw-Text ($x + 12) ($y + 94) 'rel.008  ·  CANARY' 10 $Teal $true $true
Draw-Text ($x + 12) ($y + 122) 'rel.007  ·  PAUSED' 10 $Amber $false $true
Draw-Text ($x + 12) ($y + 150) 'rel.006  ·  REJECTED' 10 $Red $false $true
Draw-Text ($x + 12) ($y + 194) 'Artifact ba.1793596266963' 9 $Muted $false $true
Draw-Text ($x + 12) ($y + 222) 'evaluationBinding 3a…d9' 9 $Muted $false $true
Draw-Box ($x + 254) ($y + 56) 666 277 '#ffffff' $Line
Draw-Text ($x + 270) ($y + 65) 'RELEASE / rel.008' 12 $Ink $true $true
Draw-Chip ($x + 780) ($y + 61) 'CANARY' 'amber'
Draw-Text ($x + 270) ($y + 94) 'Artifact ba.1793596266963  ·  digest sha256:3a71…d9e4' 10 $Muted $false $true
Draw-Text ($x + 270) ($y + 120) 'SEC Round round_08  ·  scope target-set:pilot-a  ·  signature keyRef:key-4' 10 $Ink $false $true
Draw-Text ($x + 270) ($y + 151) 'Batch 1/3  ·  ready 2/3  ·  观察窗 18m/30m  ·  failures 0' 10 $Ink
Draw-Line ($x + 270) ($y + 177) ($x + 895) ($y + 177)
Draw-Text ($x + 270) ($y + 188) '状态路径  APPROVED → CANARY → ONLINE_EVALUATING → ROLLOUT' 10 $Teal
Draw-Text ($x + 270) ($y + 215) '旧评估或审批范围改变时显示 staleReasons；不能直接扩量。' 10 $Amber
Draw-Button ($x + 270) ($y + 269) 110 '审批详情'
Draw-Button ($x + 390) ($y + 269) 128 '统一部署中心'
Draw-Button ($x + 528) ($y + 269) 100 '暂停' $true
Draw-Button ($x + 636) ($y + 269) 148 '全量激活' $false $true

# UI-05 Approval Center with SEC correlation and immutable payload.
$P = Draw-Screen 54 1144 '发布审批' '发布审批' 'APPROVAL CENTER' '保留真实待办/已决表；单一审批入口展示 SEC 关联事实和精确批准范围。' 5
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 '待审批' '01' 'PENDING'
Draw-Metric ($x + 194) $y 190 '已决' '24' 'signed/declined'
Draw-Metric ($x + 388) $y 190 '失效审批' '02' 'stale'
Draw-Box $x ($y + 56) 440 277 '#ffffff' $Line
Draw-Text ($x + 12) ($y + 65) '待审批发布' 13 $Ink $true
Draw-TableRow ($x + 8) ($y + 91) 424 @('Release', 'Artifact/digest', '状态') $true
Draw-TableRow ($x + 8) ($y + 119) 424 @('rel.008', 'ba.008 / 3a…d9', 'PENDING') $false $true
Draw-Text ($x + 12) ($y + 170) '已决记录 / APPROVED · REJECTED · STALE' 10 $Muted
Draw-Text ($x + 12) ($y + 197) 'Round  ·  Request  ·  Decision  ·  signer' 10 $Muted
Draw-Text ($x + 12) ($y + 227) '签名仅是决定证据，不表示部署已收敛。' 10 $Amber
Draw-Box ($x + 450) ($y + 56) 470 277 '#ffffff' $Line
Draw-Text ($x + 466) ($y + 65) 'APPROVAL DETAIL / round_08' 12 $Ink $true $true
Draw-Text ($x + 466) ($y + 92) 'SEC ApprovalRequest sec:req_21  ·  Decision sec:dec_09' 9 $Muted $false $true
Draw-Text ($x + 466) ($y + 116) 'ActionExecution sec:exec_04  ·  nonceState AVAILABLE' 9 $Muted $false $true
Draw-Text ($x + 466) ($y + 145) 'payloadHash sha256:8a09…1b23' 10 $Teal $false $true
Draw-Text ($x + 466) ($y + 170) 'approvedScope: tenant / site / role / frozen targets' 9 $Ink
Draw-Text ($x + 466) ($y + 194) 'Evaluation binding: sha256:3a71…d9e4  ·  PASS' 9 $Green $false $true
Draw-Text ($x + 466) ($y + 217) '职责分离 ✓  ·  未过期 ✓  ·  参数未变 ✓' 10 $Green
Draw-Button ($x + 466) ($y + 269) 120 '驳回并说明' $false
Draw-Button ($x + 598) ($y + 269) 150 '批准此精确范围' $true
Draw-Text ($x + 758) ($y + 277) 'nonce 原文不显示' 9 $Red

# UI-06 Unified Deployment batches and per-target convergence.
$P = Draw-Screen 1262 1144 '统一部署中心' '统一部署中心' 'UNIFIED DEPLOYMENT' '保留添加目标和发布列表；新增服务端批次门禁与 Desired/Observed/ready 行级对照。' 6
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 '部署目标' '23' '真实记录'
Draw-Metric ($x + 194) $y 190 '实例' '21' 'RuntimeInstance'
Draw-Metric ($x + 388) $y 190 '当前批次' '1 / 3' '示例'
Draw-Box $x ($y + 56) 920 58 '#ffffff' $Line
Draw-Text ($x + 12) ($y + 64) 'Batch 01  ·  PAUSED' 12 $Ink $true
Draw-Text ($x + 172) ($y + 65) 'target 3  /  accepted 3  /  observed 2  /  ready 1  /  failed 1' 10 $Ink
Draw-Text ($x + 12) ($y + 91) '观察窗 18/30 min   ·   样本 62/100   ·   failure rate 1/62   ·   next batch BLOCKED' 10 $Amber
Draw-TableRow $x ($y + 120) 920 @('实例 / 批次', 'Desired digest', 'Observed digest', 'Assignment.ready', '结果') $true
Draw-TableRow $x ($y + 148) 920 @('node-01 / 1', '3a71…d9e4', '3a71…d9e4', 'true', 'READY')
Draw-TableRow $x ($y + 176) 920 @('node-02 / 1', '3a71…d9e4', 'old…42bc', 'false', 'DIGEST_DRIFT')
Draw-TableRow $x ($y + 204) 920 @('node-03 / 1', '3a71…d9e4', 'pending', 'false', 'NO_RECEIPT')
Draw-Text ($x + 8) ($y + 244) '成功 receipt 保留；失败目标显示 attempt/errorCode；样本或阈值未决时不推进。' 10 $Muted
Draw-Button ($x + 10) ($y + 282) 136 '刷新权威状态'
Draw-Button ($x + 158) ($y + 282) 160 '推进下一批' $true $true
Draw-Button ($x + 330) ($y + 282) 126 '暂停发布' $false
Draw-Button ($x + 468) ($y + 282) 146 '查看 Assignment'

# UI-07 Rollback preview and TaskRun/external business boundaries.
$P = Draw-Screen 54 1660 'PackageRelease' 'PackageRelease · 回滚预览' 'RELEASE LINEAGE / ROLLBACK' '回滚是新的 Release 操作；不把旧节点指针或配置切换冒充业务补偿。' 7
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 'source Release' 'rel.008' 'CANARY'
Draw-Metric ($x + 194) $y 190 'target Release' 'rel.004' 'compatibility'
Draw-Metric ($x + 388) $y 190 'Assignment' '1 / 3' 'ready'
Draw-Chip ($x + 780) ($y + 11) '外部补偿 REQUIRED' 'red'
Draw-Chip ($x + 648) ($y + 11) 'source PAUSED' 'amber'
Draw-Box $x ($y + 56) 920 67 '#ffffff' $Line
Draw-Text ($x + 14) ($y + 65) '血缘  source rel.008 / ba.008 / sha256:3a…d9 → rollback rel.new → target rel.004 / ba.004 / sha256:94…02' 10 $Ink $false $true
Draw-Text ($x + 14) ($y + 94) '兼容 ✓  ·  scope ✓  ·  新 SEC Round 需要批准  ·  idempotencyKey 固定' 10 $Teal
Draw-TableRow $x ($y + 130) 920 @('实例', 'Desired / Observed', 'Assignment.ready', 'TaskRun', '收敛') $true
Draw-TableRow $x ($y + 158) 920 @('node-01', 'rel.004 / rel.004', 'true', 'RUNNING: ba.008', '待续')
Draw-TableRow $x ($y + 186) 920 @('node-02', 'rel.004 / rel.008', 'false', 'PENDING → fail-closed', 'drift')
Draw-TableRow $x ($y + 214) 920 @('node-03', 'rel.004 / pending', 'false', '新任务暂停', '等待回执')
Draw-Text ($x + 8) ($y + 251) 'RUNNING 固定原 Artifact；旧 PENDING 不改派；新 TaskRun 等新 Assignment.ready。' 10 $Ink
Draw-Text ($x + 8) ($y + 273) 'MES / ERP / QMS 外部副作用须独立补偿并核实 businessReceipt；配置回滚不撤销业务写入。' 10 $Red
Draw-Button ($x + 10) ($y + 302) 160 '创建回滚 Release' $true
Draw-Button ($x + 182) ($y + 302) 136 '复制影响摘要'
Draw-Text ($x + 332) ($y + 309) '只有目标 Assignment 收敛后才能显示“回滚完成”。' 10 $Muted

# Footer and deterministic PNG output.
# UI-08 Assignment and TaskRun: keep control-plane intent separate from task execution facts.
$P = Draw-Screen 1262 1660 '统一部署中心' 'Assignment / TaskRun 收敛详情' 'ASSIGNMENT AUTHORITY · TASKRUN PINNING' '从统一部署/运行中心进入；显示发布目标、节点回执和任务版本事实。' 8
$x = $P.X; $y = $P.Y
Draw-Metric $x $y 190 'RuntimeInstance' '21' '真实来源'
Draw-Metric ($x + 194) $y 190 'ReleaseTarget' '23' '配置'
Draw-Metric ($x + 388) $y 190 'Ready' '01' 'Observed 派生'
Draw-Box $x ($y + 56) 300 277 '#ffffff' $Line
Draw-Text ($x + 12) ($y + 65) 'Assignment 列表' 13 $Ink $true
Draw-Text ($x + 12) ($y + 94) 'asg_004  ·  node-01  ·  READY' 10 $Teal $true $true
Draw-Text ($x + 12) ($y + 122) 'asg_005  ·  node-02  ·  DRIFT' 10 $Red $false $true
Draw-Text ($x + 12) ($y + 150) 'asg_006  ·  node-03  ·  PENDING' 10 $Amber $false $true
Draw-Text ($x + 12) ($y + 193) '按 instance × role 定位；' 10 $Muted
Draw-Text ($x + 12) ($y + 215) '多个 Assignment 不得造成' 10 $Muted
Draw-Text ($x + 12) ($y + 237) '同一进程多 Artifact 歧义。' 10 $Muted
Draw-Box ($x + 310) ($y + 56) 610 277 '#ffffff' $Line
Draw-Text ($x + 324) ($y + 65) 'ASSIGNMENT / asg_005' 12 $Ink $true $true
Draw-Chip ($x + 780) ($y + 61) 'DRIFT' 'red'
Draw-Text ($x + 324) ($y + 95) 'Desired  rel.008 · ba.008 · sha256:3a71…d9e4' 10 $Ink $false $true
Draw-Text ($x + 324) ($y + 120) 'Observed rel.007 · ba.007 · sha256:94c2…42bc · seq 91' 10 $Red $false $true
Draw-Text ($x + 324) ($y + 146) 'acceptNewTasks true  /  observedAcceptNewTasks false' 10 $Amber
Draw-Text ($x + 324) ($y + 172) 'Fleet.ready false  ·  lastError DIGEST_MISMATCH' 10 $Red $true
Draw-Line ($x + 324) ($y + 198) ($x + 900) ($y + 198)
Draw-Text ($x + 324) ($y + 209) 'TaskRun tr_008  RUNNING  → pinned Artifact ba.008 (不改写)' 10 $Ink $false $true
Draw-Text ($x + 324) ($y + 232) 'TaskRun tr_009  PENDING  → dispatch 时重新校验，失败关闭' 9 $Muted $false $true
Draw-Text ($x + 324) ($y + 254) '新任务只在目标 Artifact/digest 对齐且 Fleet.ready 后接单。' 9 $Teal
Draw-Button ($x + 324) ($y + 286) 140 '查看 TaskRun' $false
Draw-Button ($x + 474) ($y + 286) 154 '刷新实例回执'

Draw-Text 56 2170 '基线来源：localhost:7100 UI / console RoleReleasePages.tsx · TaskPackageStudio.tsx · GovernanceChainPages.tsx · DeploymentsPage.tsx。新字段与状态是提案。' 13 $Muted
$G.Dispose()
$Image.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$Image.Dispose()
Write-Output $Out
