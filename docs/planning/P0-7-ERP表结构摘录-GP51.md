# 附件：鼎捷 GP5.1 表结构摘录（来自 GP51.chm，2026-11-24）

> 用途：P0-7 齐套检查场景的数据源字段依据；仅摘录相关表（工单/备料/库存/料件）。完整 1840 张表未入库。

## 工单档 sfb_file  (asf/sfb_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|
| sfb01      VARCHAR2(16)     工单编号 |
| sfb02      NUMBER(5)        工单型态 |
| sfb03      VARCHAR2(24)     在制品会计科目 |
| sfb04      VARCHAR2(1)      工单状态 |
| sfb05      VARCHAR2(40)     料件编号 |
| sfb06      VARCHAR2(6)      使用制程编号 |
| sfb07      VARCHAR2(4)      版本 |
| sfb071     DATE             产品结构指定有效日期 |
| sfb08      NUMBER(15,3)     生产数量 |
| sfb081     NUMBER(15,3)     已发料套数 |
| sfb09      NUMBER(15,3)     完工入库数量 |
| sfb10      NUMBER(15,3)     再加工数量 |
| sfb11      NUMBER(15,3)     F.Q.C 数量 |
| sfb111     NUMBER(15,3)     No Use |
| sfb12      NUMBER(15,3)     报废数量 |
| sfb121     NUMBER(15,3)     在制盘盈亏量 |
| sfb122     NUMBER(15,3)     No Use |
| sfb13      DATE             预计起始生产日期 |
| sfb14      VARCHAR2(5)      预计起始生产时间 |
| sfb15      DATE             预计结束生产日期 |
| sfb16      VARCHAR2(5)      预计结束生产时间 |
| sfb17      NUMBER(5)        已完工制程序号 |
| sfb18      DATE             最近一次作业完工日期 |
| sfb19      VARCHAR2(5)      最近一次作业完工时间 |
| sfb20      DATE             MPS/MRP 需求日期 |
| sfb21      VARCHAR2(5)      MPS/MRP 需求时间 |
| sfb22      VARCHAR2(16)     订单编号/预测工单编号 |
| sfb221     NUMBER(5)        订单项次/预测工单项次 |
| sfb222     VARCHAR2(16)     APS 单据编号 |
| sfb23      VARCHAR2(1)      备料档产生否 |
| sfb24      VARCHAR2(1)      制程追踪档产生否 |
| sfb25      DATE             实际开工日 |
| sfb251     DATE             预计发放日期 |
| sfb26      VARCHAR2(5)      发料日期 |
| sfb27      VARCHAR2(10)     专案号码 |
| sfb271     NUMBER(5)        专案号码-顺序 |
| sfb28      VARCHAR2(1)      工单结案状态 |
| sfb29      VARCHAR2(1)      可用否 |
| sfb30      VARCHAR2(10)     预计工单完工入库仓库别 |
| sfb31      VARCHAR2(10)     预计工单完工入库储位 |
| sfb32      VARCHAR2(2)      起始排程方法 |
| sfb33      VARCHAR2(2)      最近排程方法 |
| sfb34      NUMBER(6,3)      C/R 比率 |
| sfb35      VARCHAR2(1)      异动码 |
| sfb36      DATE             工单发料结束日期 |
| sfb37      DATE             工单发料及工时结束日 |
| sfb38      DATE             工单成本会计结束日期 |
| sfb39      VARCHAR2(1)      完工方式 |
| sfb40      NUMBER(5)        优先顺序 |
| sfb41      VARCHAR2(1)      冻结码 |
| sfb42      NUMBER(5)        工单展开阶数 |
| sfb81      DATE             输入日期 |
| sfb82      VARCHAR2(10)     制造部门/委外厂商 |
| sfb85      VARCHAR2(16)     PBI NO(Picking Batch ID) |
| sfb86      VARCHAR2(16)     母工单号码 |
| sfb87      VARCHAR2(1)      确认否 |
| sfb88      VARCHAR2(16)     料表编号 |
| sfb91      VARCHAR2(16)     制造通知单 |
| sfb92      NUMBER(5)        项次 |
| sfb93      VARCHAR2(1)      制程否 |
| sfb94      VARCHAR2(1)      FQC否 |
| sfb95      VARCHAR2(20)     特性代码 |
| sfb96      VARCHAR2(1)      No Use |
| sfb97      VARCHAR2(15)     手册编号 |
| sfb98      VARCHAR2(10)     成本中心 |
| sfb99      VARCHAR2(1)      重工否 |
| sfb100     VARCHAR2(1)      委外型态 |
| sfb101     NUMBER(5)        变更序号 |
| sfbacti    VARCHAR2(1)      资料有效码 |
| sfbuser    VARCHAR2(10)     资料所有者 |
| sfbgrup    VARCHAR2(6)      资料所有群 |
| sfbmodu    VARCHAR2(10)     资料更改者 |
| sfbdate    DATE             最近修改日 |
| sfb1001    VARCHAR2(20)     保税核准文号 |
| sfb1002    VARCHAR2(1)      保税核销否 |
| sfb1003    VARCHAR2(16)     保税放行单号 |
| sfb102     VARCHAR2(10)     生产线 |

## 备料档 sfa_file  (asf/sfa_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|
| sfa01      VARCHAR2(16)     工单编号 |
| sfa02      NUMBER(5)        工单型态 |
| sfa03      VARCHAR2(40)     料件编号 |
| sfa04      NUMBER(15,3)     原发数量 |
| sfa05      NUMBER(15,3)     应发数量 |
| sfa06      NUMBER(15,3)     已发数量 |
| sfa061     NUMBER(15,3)     已领数量 |
| sfa062     NUMBER(15,3)     超领数量 |
| sfa063     NUMBER(15,3)     报废数量 |
| sfa064     NUMBER(15,3)     盘损数量 |
| sfa065     NUMBER(15,3)     委外代买量 |
| sfa066     NUMBER(15,3)     委外代买已交量 |
| sfa07      NUMBER(15,3)     欠料数量 |
| sfa08      VARCHAR2(6)      作业编号 |
| sfa09      NUMBER(5)        前置时间调整 |
| sfa10      VARCHAR2(5)      前置时间调整 |
| sfa11      VARCHAR2(1)      旗标 |
| sfa12      VARCHAR2(4)      发料单位 |
| sfa13      NUMBER(16,8)     发料单位/库存单位换算率 |
| sfa14      VARCHAR2(4)      成本单位 |
| sfa15      NUMBER(16,8)     成本单位/材料成本档成本单位 |
| sfa16      NUMBER(16,8)     标准单位用量 |
| sfa161     NUMBER(16,8)     实际单位用量 (Actual QPA) |
| sfa25      NUMBER(15,3)     未备料量 |
| sfa26      VARCHAR2(1)      替代码 |
| sfa27      VARCHAR2(40)     被替代料号 |
| sfa28      NUMBER(12,3)     替代率 |
| sfa29      VARCHAR2(40)     上阶料号 |
| sfa30      VARCHAR2(10)     指定仓库 |
| sfa31      VARCHAR2(10)     指定储位 |
| sfa91      VARCHAR2(1)      USER DEFINE |
| sfa92      VARCHAR2(1)      USER DEFINE |
| sfa93      VARCHAR2(1)      USER DEFINE |
| sfa94      VARCHAR2(1)      USER DEFINE |
| sfa95      VARCHAR2(1)      USER DEFINE |
| sfa96      VARCHAR2(1)      USER DEFINE |
| sfa97      VARCHAR2(1)      USER DEFINE |
| sfa98      VARCHAR2(1)      USER DEFINE |
| sfa99      VARCHAR2(1)      USER DEFINE |
| sfa100     NUMBER(6,3)      发料误差允许率 |
| sfaacti    VARCHAR2(1)      资料有效码 |
| sfa32      VARCHAR2(1)      代买料否 |

## 库存资料明细档 img_file  (aim/img_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|
| img01      VARCHAR2(40)     料件编号 |
| img02      VARCHAR2(10)     仓库编号 |
| img03      VARCHAR2(10)     储位 |
| img04      VARCHAR2(24)     批号 |
| img05      VARCHAR2(16)     参考号码 |
| img06      NUMBER(5)        参考序号 |
| img07      VARCHAR2(4)      采购单位/生产单位 |
| img08      NUMBER(15,3)     收货数量 |
| img09      VARCHAR2(4)      库存单位 |
| img10      NUMBER(15,3)     库存数量 |
| img11      NUMBER(15,3)     No Use |
| img12      NUMBER(15,3)     No Use |
| img13      DATE             制造日期 |
| img14      DATE             最近一次盘点日期 |
| img15      DATE             最近一次收料日期 |
| img16      DATE             最近一次发料日期 |
| img17      DATE             最近一次异动日期 |
| img18      DATE             有效日期 |
| img19      VARCHAR2(10)     库存等级 |
| img20      NUMBER(16,8)     单位数量换算率 |
| img21      NUMBER(16,8)     单位数量换算率-对料件库存单位 |
| img22      VARCHAR2(1)      仓储类别 |
| img23      VARCHAR2(1)      是否为可用仓储 |
| img24      VARCHAR2(1)      是否为ＭＲＰ可用仓储 |
| img25      VARCHAR2(1)      保税与否 |
| img26      VARCHAR2(24)     仓储所属会计科目 |
| img27      NUMBER(5)        工单发料优先顺序 |
| img28      NUMBER(5)        销售出货优先顺序 |
| img30      NUMBER(15,5)     直接材料成本 |
| img31      NUMBER(15,5)     间接材料成本 |
| img32      NUMBER(15,5)     厂外加工材料成本 |
| img33      NUMBER(15,5)     厂外加工人工成本 |
| img34      NUMBER(16,8)     库存单位对成本单位的转换率 |
| img35      VARCHAR2(10)     专案号码 |
| img36      VARCHAR2(4)      外观编号 |
| img37      DATE             呆滞日期 |

## 料件资料主档 ima_file  (aim/ima_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|
| ima01      VARCHAR2(40)     料件编号 |
| ima02      VARCHAR2(120)    品名 |
| ima021     VARCHAR2(120)    规格 |
| ima03      VARCHAR2(20)     目录参考号码 |
| ima04      VARCHAR2(255)    工程图号 |
| ima05      VARCHAR2(10)     目前使用版本 |
| ima06      VARCHAR2(10)     分群码 |
| ima07      VARCHAR2(1)      ABC码 |
| ima08      VARCHAR2(1)      来源码 |
| ima09      VARCHAR2(10)     其他分群码 一 |
| ima10      VARCHAR2(10)     其他分群码 二 |
| ima11      VARCHAR2(10)     其他分群码 三 |
| ima12      VARCHAR2(10)     其他分群码 四 |
| ima13      VARCHAR2(40)     规格组件料件编号 |
| ima14      VARCHAR2(1)      是否为工程料件 |
| ima15      VARCHAR2(1)      保税与否 |
| ima16      NUMBER(5)        低阶码 |
| ima17      VARCHAR2(4)      No Use |
| ima18      NUMBER(15,3)     单位重量 |
| ima19      VARCHAR2(4)      保税料件进出口分类统计用类 |
| ima20      NUMBER(9,3)      保税料件年度盘差容许率 |
| ima21      VARCHAR2(20)     保税料件税则编号 |
| ima22      NUMBER(9,3)      保税料件应补税税率 |
| ima23      VARCHAR2(10)     仓管员 |
| ima24      VARCHAR2(1)      检验码 |
| ima25      VARCHAR2(4)      库存单位 |
| ima26      NUMBER(15,3)     MPS/MRP可用库存数量 |
| ima261     NUMBER(15,3)     不可用库存数量 |
| ima262     NUMBER(15,3)     库存可用数量 |
| ima27      NUMBER(15,3)     安全库存量 |
| ima271     NUMBER(15,3)     最高储存数量 |
| ima28      NUMBER(15,3)     安全库存期间 |
| ima29      DATE             最近异动日期 |
| ima30      DATE             最近盘点日期 |
| ima31      VARCHAR2(4)      销售单位 |
| ima32      NUMBER(20,6)     标准销售订价 |
| ima33      NUMBER(20,6)     最近销售单价 |
| ima34      VARCHAR2(10)     成本中心 |
| ima35      VARCHAR2(10)     主要仓库别 |
| ima36      VARCHAR2(10)     主要储位别 |
| ima37      VARCHAR2(1)      补货策略码 |
| ima38      NUMBER(15,3)     再补货点 |
| ima39      VARCHAR2(24)     料件所属会计科目 |
| ima40      NUMBER(15,3)     累计使用数量  期间 |
| ima41      NUMBER(15,3)     累计使用数量  年度 |
| ima42      VARCHAR2(1)      批号追踪方式 |
| ima43      VARCHAR2(10)     采购员 |
| ima44      VARCHAR2(4)      采购单位 |
| ima45      NUMBER(15,3)     采购单位倍量 |
| ima46      NUMBER(15,3)     最少采购数量 |
| ima47      NUMBER(9,4)      采购损耗率 |
| ima48      NUMBER(15,3)     采购安全期 |
| ima49      NUMBER(15,3)     到厂前置期 |
| ima491     NUMBER(15,3)     入库前置期 |
| ima50      NUMBER(15,3)     请购安全期 |
| ima51      NUMBER(15,3)     经济订购量 |
| ima52      NUMBER(15,3)     平均订购量 |
| ima53      NUMBER(20,6)     最近采购单价 |
| ima531     NUMBER(20,6)     市价 |
| ima532     DATE             市价最近更新日期 |
| ima54      VARCHAR2(10)     主要供应厂商 |
| ima55      VARCHAR2(4)      生产单位 |
| ima56      NUMBER(15,3)     生产单位倍量 |
| ima561     NUMBER(15,3)     最少生产数量 |
| ima562     NUMBER(9,4)      生产损耗率 |
| ima57      NUMBER(5)        成本阶数 |
| ima571     VARCHAR2(40)     主制程料件 |
| ima58      NUMBER(15,3)     最后人工工时 |
| ima59      NUMBER(15,3)     固定前置时间 |
| ima60      NUMBER(15,3)     变动前置时间 |
| ima61      NUMBER(15,3)     QC 前置时间 |
| ima62      NUMBER(15,3)     最大累计前置时间 |
| ima63      VARCHAR2(4)      发料单位 |
| ima64      NUMBER(15,3)     发料单位倍量 |
| ima641     NUMBER(15,3)     最少发料数量 |
| ima65      NUMBER(15,3)     发料安全存量 |
| ima66      NUMBER(15,3)     发料安全期 |
| ima67      VARCHAR2(10)     计划员 |
| ima68      NUMBER(15,3)     需求时距 |
| ima69      NUMBER(15,3)     计划时距 |
| ima70      VARCHAR2(1)      消耗料件 |
| ima71      NUMBER(5)        储存有效天数 |
| ima72      NUMBER(15,3)     成本单位的库存数量 |
| ima73      DATE             最近入库日 |
| ima74      DATE             最近出库日 |
| ima86      VARCHAR2(4)      成本单位 |
| ima87      VARCHAR2(10)     成本项目--材料 |
| ima871     NUMBER(9,4)      间接物料分摊率 |
| ima872     VARCHAR2(10)     材料制造费用成本项目 |
| ima873     NUMBER(9,4)      间接人工分摊率 |
| ima874     VARCHAR2(10)     人工制造费用成本项目 |
| ima88      NUMBER(15,3)     期间采购数量 |
| ima881     DATE             期间采购最近采购日期 |
| ima89      NUMBER(5)        期间采购使用的期间 |
| ima90      NUMBER(5)        期间采购使用的期间 |
| ima91      NUMBER(20,6)     平均采购单价 |
| ima92      VARCHAR2(1)      NET CHANGE  flag |
| ima93      VARCHAR2(8)      新料件处理状况 |
| ima94      VARCHAR2(6)      备料量 |
| ima95      NUMBER(20,6)     保税单价 |
| ima75      VARCHAR2(15)     No Use |
| ima76      VARCHAR2(10)     No Use |
| ima77      NUMBER(16,8)     No Use |
| ima78      NUMBER(5)        预算成本阶数 |
| ima79      NUMBER(5)        No Use |
| ima80      NUMBER(5)        发料低阶码 |
| ima81      NUMBER(5)        No Use |
| ima82      NUMBER(5)        No Use |
| ima83      NUMBER(5)        No Use |
| ima84      NUMBER(5)        No Use |
| ima85      NUMBER(5)        No Use |
| ima851     VARCHAR2(10)     预设工作区 |
| ima852     VARCHAR2(1)      是否为量产料件 |
| ima853     VARCHAR2(1)      检查该料件是否已卷算过 |
| ima96      NUMBER(5)        No Use |
| ima97      NUMBER(5)        No Use |
| ima98      NUMBER(20,6)     月加权平均售价 |
| ima99      NUMBER(15,3)     再补货量 |
| ima100     VARCHAR2(1)      检验程度 |
| ima101     VARCHAR2(1)      检验水准 |

## sma_file  (asm/sma_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|
| sma00      VARCHAR2(1)      KEY VALUE(0) |
| sma01      VARCHAR2(1)      目前 Tiptop 系统是否可开放使 |
| sma02      VARCHAR2(1)      是否与销售管理系统相连 |
| sma03      VARCHAR2(1)      是否与总帐管理系统相连 |
| sma04      VARCHAR2(1)      是否与应付帐款管理系统相连 |
| sma05      VARCHAR2(1)      是否与批次追踪管理系统相连 |
| sma06      VARCHAR2(1)      是否与专案管理系统相连 |
| sma07      VARCHAR2(1)      是否与条码系统相连 |
| sma08      VARCHAR2(1)      是否与量产制造管理系统相连 |
| sma09      VARCHAR2(1)      是否可在产品结构维护作业处 |
| sma10      VARCHAR2(1)      会计科目参照对应资料维护作 |
| sma11      VARCHAR2(1)      '0':台湾 |
| sma12      VARCHAR2(1)      是否为使用多仓储管理 |
| sma13      NUMBER(9,4)      料件库存ABC分类 到A类所占百 |
| sma14      NUMBER(9,4)      料件库存ABC分类 到B类所占百 |
| sma15      NUMBER(5)        ABC分类 A类循环盘点周期建议 |
| sma16      NUMBER(5)        ABC分类 B类循环盘点周期建议 |
| sma17      NUMBER(5)        ABC分类 C类循环盘点周期建议 |
| sma18      VARCHAR2(1)      低阶码是否需重新计算 |
| sma19      NUMBER(5)        产品结构项次间隔数目 |
| sma20      NUMBER(5)        过期资料保留期间数 |
| sma21      DATE             最后一次MRP需求展开日期 |
| sma22      VARCHAR2(1)      MRP需求时使用时距 |
| sma23      VARCHAR2(1)      人工成本取得计算方式 |
| sma24      VARCHAR2(1)      是否使用标准成本制 |
| sma25      VARCHAR2(1)      采购料件成本计算方式 |
| sma26      VARCHAR2(1)      工单生产制程追踪设定 |
| sma27      VARCHAR2(1)      工单下阶备料资料产生时机 |
| sma28      VARCHAR2(1)      工单排程使用方式 |
| sma29      VARCHAR2(1)      No Use |
| sma30      DATE             目前系统使用的工作日 |
| sma31      VARCHAR2(1)      是否使用请购功能 |
| sma32      VARCHAR2(1)      请购与采购是否要互相勾稽 |
| sma33      VARCHAR2(1)      请购与采购若勾稽时，差异处 |
| sma341     NUMBER(9,4)      A类 采购数量大于请购数量之 |
| sma342     NUMBER(9,4)      B类 采购数量大于请购数量之 |
| sma343     NUMBER(9,4)      C类 采购数量大于请购数量之 |
| sma351     NUMBER(9,4)      A类 采购单价大于请购单价之 |
| sma352     NUMBER(9,4)      B类 采购单价大于请购单价之 |
| sma353     NUMBER(9,4)      C类 采购单价大于请购单价之 |
| sma36      VARCHAR2(1)      是否使用采购预算 |
| sma37      NUMBER(9,4)      采购预算超限比率 |
| sma38      VARCHAR2(1)      是否可在请购/采购单维护作业 |
| sma39      VARCHAR2(1)      是否可不经由'仓储基本资料维 |
| sma401     NUMBER(9,4)      A类 超短交限率 |
| sma402     NUMBER(9,4)      B类 超短交限率 |
| sma403     NUMBER(9,4)      C类 超短交限率 |
| sma41      VARCHAR2(1)      外购收货是否检查提单号码 |
| sma42      VARCHAR2(1)      料件存放位置管制方式 |
| sma43      VARCHAR2(1)      库存成本计价方式 |
| sma44      VARCHAR2(1)      请购单是否可直接输入 |
| sma45      VARCHAR2(1)      采购单是否可直接输入 |
| sma46      VARCHAR2(1)      分隔符号 |
| sma47      VARCHAR2(1)      ABC码计算设定方式 |
| sma48      NUMBER(5)        ABC码计算期间数设定 |
| sma49      VARCHAR2(1)      ABC码排定标准设定 |
| sma50      VARCHAR2(1)      库存发料使用方式 |
| sma51      NUMBER(5)        目前单据输入会计年度 |
| sma52      NUMBER(5)        目前单据输入会计期别 |
| sma53      DATE             成本关帐日期 |
| sma54      VARCHAR2(1)      是否使用制程 |
| sma55      VARCHAR2(1)      是否做制程单元管理 |
| sma551     NUMBER(5)        每人每天工作时间 |
| sma56      VARCHAR2(1)      料需求规划时供给量是否考虑 |
| sma57      VARCHAR2(1)      料需求规划时供给量中对采购 |
| sma58      VARCHAR2(1)      是否使用成本项目结构 |
| sma59      VARCHAR2(1)      工作站是否使用工作站工作历 |
| sma60      VARCHAR2(1)      系统处理中料号输入是否采分 |
| sma601     NUMBER(5)        料号第一段长度 |
| sma602     NUMBER(5)        料号第二段长度 |
| sma603     NUMBER(5)        料号第三段长度 |
| sma604     NUMBER(5)        料号第四段长度 |
| sma605     NUMBER(5)        料号第五段长度 |
| sma609     VARCHAR2(1)      料号每段资料是否向右靠齐 |
| sma61      VARCHAR2(1)      厂外加工成本取得方式 |
| sma62      VARCHAR2(1)      料件供应商管制方式 |
| sma63      VARCHAR2(1)      料件供应商控制方式 |
| sma64      VARCHAR2(1)      品名是否采用规则化输入法 |
| sma65      VARCHAR2(1)      产品结构的元件通常以何顺序 |
| sma66      VARCHAR2(1)      工单备料时是否自动取代 |
| sma67      VARCHAR2(1)      工单备料时是否自动替代 |
| sma68      NUMBER(9,4)      快速移动料件周转率 |
| sma69      NUMBER(9,4)      平速移动件周转率 |
| sma70      VARCHAR2(1)      工单工时收集方式 |
| sma71      VARCHAR2(1)      工单产生下阶备料时是否考虑 |
| sma72      VARCHAR2(1)      工单是否使用三阶段式结案步 |
| sma73      VARCHAR2(1)      工单完工数量是否检查发料最 |
| sma74      NUMBER(9,4)      工单完工量作勾稽时可容许差 |
| sma75      VARCHAR2(10)     预设的在制品存放仓库 |
| sma76      VARCHAR2(10)     预设的在制品存放储位 |
| sma77      VARCHAR2(1)      已核准之单据变动时是否需重 |
| sma78      VARCHAR2(1)      工单下阶备料产生时计量单位 |
| sma79      VARCHAR2(1)      是否使用保税系统 |
| sma80      VARCHAR2(1)      工单工时输入方式 |
| sma81      VARCHAR2(1)      分针以时针表示方式 |
| sma82      VARCHAR2(1)      成本计算考虑间接物料方式 |
| sma83      VARCHAR2(1)      以核价档与料件供应商取低者 |
| sma84      NUMBER(9,4)      采购单价大于最近采购单价之 |
| sma841     VARCHAR2(1)      采购单价取价方式 |
| sma842     VARCHAR2(1)      采购单发出时, 更新料件供应 |
| sma843     VARCHAR2(1)      采购单发出时, 更新料件主档 |
| sma844     VARCHAR2(1)      采购单发出时, 更新料件主档 |
| sma845     VARCHAR2(1)      低阶码可否部份重计 |
| sma846     VARCHAR2(1)      产品结构有异动时是否自动执 |
| sma847     VARCHAR2(10)     第一码杂发单是否要输入部门 |
| sma848     VARCHAR2(10)     工单展备料时,若下阶料件须开 |
| sma849     NUMBER(5)        Run Card 制程追踪产生项次间隔 |
| sma85      VARCHAR2(1)      收料数量大于采购数量且超出 |
| sma86      VARCHAR2(5)      帐别编号 |
| sma87      VARCHAR2(10)     总帐所在营运中心编号 |
| sma88      VARCHAR2(1)      两阶段营运中心调拨,拨出单号 |
| sma881     VARCHAR2(1)      料件月平均成本单价采用方式 |
| sma882     VARCHAR2(1)      库存量为零时,是否删除库存资 |
| sma883     VARCHAR2(1)      试产性工单是否展至尾阶 |
| sma884     VARCHAR2(1)      两阶段仓库调拨,拨出单号是否 |
| sma885     VARCHAR2(1)      No Use |
| sma886     VARCHAR2(10)     第一码:采购单部份交货否预设 |
| sma887     VARCHAR2(10)     第一码 : 工单备料是否必须存 |
| sma888     VARCHAR2(10)     第一码 : 产品结构列印时是否 |
| sma889     VARCHAR2(10)     LCM 法则 |

## 备料档 mmh_file  (amm/mmh_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|
| mmh01      VARCHAR2(16)     开发执行单编号 |
| mmh011     VARCHAR2(16)     模治具工单编号 |
| mmh02      NUMBER(5)        开发执行单项次 |
| mmh03      VARCHAR2(40)     料件编号 |
| mmh04      NUMBER(15,3)     原发数量 |
| mmh05      NUMBER(15,3)     应发数量 |
| mmh06      NUMBER(15,3)     已发数量 |
| mmh061     NUMBER(15,3)     已领数量 |
| mmh062     NUMBER(15,3)     超领数量 |
| mmh063     NUMBER(15,3)     报废数量 |
| mmh064     NUMBER(15,3)     盘损数量 |
| mmh065     NUMBER(15,3)     委外代买量 |
| mmh066     NUMBER(15,3)     委外代买已交量 |
| mmh07      NUMBER(15,3)     欠料数量 |
| mmh08      VARCHAR2(6)      作业编号 |
| mmh09      NUMBER(5)        前置时间调整 |
| mmh10      VARCHAR2(5)      前置时间调整 |
| mmh11      VARCHAR2(1)      旗标 |
| mmh12      VARCHAR2(4)      发料单位 |
| mmh13      NUMBER(16,8)     发料单位/库存单位换算率 |
| mmh14      VARCHAR2(4)      成本单位 |
| mmh15      NUMBER(16,8)     成本单位/材料成本档成本单位 |
| mmh16      NUMBER(16,8)     标准单位用量 |
| mmh161     NUMBER(16,8)     实际单位用量 (Actual QPA) |
| mmh25      NUMBER(15,3)     未备料量 |
| mmh26      VARCHAR2(1)      替代码 |
| mmh27      VARCHAR2(40)     被替代料号 |
| mmh28      NUMBER(6,3)      替代率 |
| mmh29      VARCHAR2(20)     上阶料号 |
| mmh30      VARCHAR2(10)     指定仓库 |
| mmh31      VARCHAR2(10)     指定储位 |
| mmh91      VARCHAR2(1)      使用者自订 |
| mmh92      VARCHAR2(1)      使用者自订 |
| mmh93      VARCHAR2(1)      使用者自订 |
| mmh94      VARCHAR2(1)      使用者自订 |
| mmh95      VARCHAR2(1)      使用者自订 |
| mmh96      VARCHAR2(1)      使用者自订 |
| mmh97      VARCHAR2(1)      使用者自订 |
| mmh98      VARCHAR2(1)      使用者自订 |
| mmh99      VARCHAR2(1)      使用者自订 |
| mmhacti    VARCHAR2(1)      资料有效码 |

## ICD料件/刻号/BIN库存主档 idc_file  (aim/idc_file.txt)
| 字段 | 类型 | 说明 |
|---|---|---|

