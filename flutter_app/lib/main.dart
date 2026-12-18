import 'dart:async';
import 'dart:convert';
import 'dart:io';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import 'answer_queue.dart';

const baseUrl = String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:8033');
const channel = MethodChannel('qisi/native');
void main() => runApp(const MaterialApp(debugShowCheckedModeBanner: false, home: LearningPage()));

class LearningPage extends StatefulWidget {
  const LearningPage({super.key});
  @override
  State<LearningPage> createState() => _LearningPageState();
}

class _LearningPageState extends State<LearningPage> with WidgetsBindingObserver {
  AnswerQueue? queue;
  Map<String, dynamic>? quiz;
  Map<String, dynamic>? report;
  String learner = 'u_1001';
  int question = 0;
  int? selected;
  bool busy = false, syncing = false;
  String status = '正在连接服务';
  Timer? timer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    initialize();
  }

  Future<void> initialize() async {
    final preferences = await SharedPreferences.getInstance();
    queue = AnswerQueue(preferences);
    await load();
    await sync();
    timer = Timer.periodic(const Duration(seconds: 15), (_) => sync());
  }

  Future<Map<String, dynamic>> getJson(String path) async {
    final response = await http.get(Uri.parse('$baseUrl$path')).timeout(const Duration(seconds: 5));
    if (response.statusCode != 200) throw HttpException('HTTP ${response.statusCode}');
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  Future<void> load() async {
    try {
      final values = await Future.wait([getJson('/api/quiz'), getJson('/api/report/$learner')]);
      if (!mounted) return;
      setState(() { quiz = values[0]; report = values[1]; status = '已连接'; });
    } catch (_) {
      if (mounted) setState(() { status = '服务不可达，已加载的题目可以离线作答'; });
    }
  }

  Future<http.Response> send(Map<String, dynamic> answer) => http.post(
    Uri.parse('$baseUrl/api/answer'), headers: {'Content-Type': 'application/json'}, body: jsonEncode(answer),
  ).timeout(const Duration(seconds: 5));

  Future<void> submit() async {
    if (selected == null || quiz == null || queue == null || busy) return;
    final now = DateTime.now().millisecondsSinceEpoch;
    final answer = <String, dynamic>{'learner_id': learner, 'node_id': quiz!['node_id'],
      'index': question, 'answer': selected, 'client_id': '${learner}_${now}_${const Uuid().v4()}',
      'ts': now, 'status': 'pending', 'attempts': 0};
    setState(() => busy = true);
    try {
      final response = await send(answer);
      if (response.statusCode >= 500 || response.statusCode == 408 || response.statusCode == 429) throw const SocketException('retry');
      if (response.statusCode >= 400) {
        if (mounted) setState(() => status = '提交失败：${response.statusCode}');
      } else {
        final result = jsonDecode(response.body) as Map;
        await load();
        if (mounted) setState(() => status = result['correct'] == true ? '回答正确，已提交' : '回答错误，已提交');
      }
    } catch (_) {
      try {
        await queue!.add(answer);
        if (mounted) setState(() => status = '已离线保存，联网后自动同步');
      } catch (_) {
        if (mounted) setState(() => status = '本机保存失败，请重试');
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> sync() async {
    if (queue == null || syncing) return;
    syncing = true;
    var success = 0;
    try {
      final pending = queue!.read()..sort((a, b) => (a['ts'] as int).compareTo(b['ts'] as int));
      for (final item in pending.where((element) => element['status'] == 'pending')) {
        try {
          final response = await send(item);
          if (response.statusCode >= 500 || response.statusCode == 408 || response.statusCode == 429) break;
          final current = queue!.read();
          if (response.statusCode >= 400) {
            for (final entry in current.where((element) => element['client_id'] == item['client_id'])) {
              entry['status'] = 'failed'; entry['attempts'] = (entry['attempts'] as int) + 1; entry['error'] = 'HTTP ${response.statusCode}';
            }
          } else {
            current.removeWhere((element) => element['client_id'] == item['client_id']);
            success++;
          }
          await queue!.save(current);
        } catch (_) { break; }
      }
      if (success > 0) {
        await load();
        if (mounted) setState(() => status = '已同步 $success 条答案');
      }
    } finally {
      syncing = false;
      if (mounted) setState(() {});
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) { if (state == AppLifecycleState.resumed) { load(); sync(); } }
  @override
  void dispose() { timer?.cancel(); WidgetsBinding.instance.removeObserver(this); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    final items = (quiz?['items'] as List?) ?? [];
    final entry = items.isNotEmpty ? items[question] as Map<String, dynamic> : null;
    final pending = queue?.read().where((item) => item['status'] == 'pending').length ?? 0;
    return Scaffold(appBar: AppBar(title: const Text('启思 · 学习练习'), backgroundColor: const Color(0xffd9eee6)),
      body: SafeArea(child: ListView(padding: const EdgeInsets.all(20), children: [
        Text(status, key: const Key('status')),
        const SizedBox(height: 12),
        DropdownButtonFormField<String>(initialValue: learner, decoration: const InputDecoration(labelText: '学习者'),
          items: ['u_1001','u_1002','u_1003'].map((id) => DropdownMenuItem(value:id, child:Text(id))).toList(),
          onChanged: (value) { if (value != null) { setState(() {learner=value; report=null;}); load(); } }),
        const SizedBox(height: 18),
        Text('有效作答 ${report?['count'] ?? '—'} 次', style: Theme.of(context).textTheme.titleMedium),
        if (items.isNotEmpty) ...[
          DropdownButton<int>(value: question, items: List.generate(items.length, (i) => DropdownMenuItem(value:i, child:Text('练习 ${i+1}'))),
            onChanged: (value) { if (value != null) setState(() {question=value; selected=null;}); }),
          Text(entry!['prompt'] as String, style: Theme.of(context).textTheme.titleLarge),
          RadioGroup<int>(groupValue:selected,onChanged:(value)=>setState(()=>selected=value),child:Column(children:[
            for (var i=0; i<(entry['options'] as List).length; i++)
              RadioListTile<int>(title:Text(entry['options'][i] as String), value:i),
          ])),
          FilledButton(onPressed:busy ? null : submit, child:const Text('提交答案')),
        ] else const Text('请先联网加载练习题'),
        const SizedBox(height: 16),
        OutlinedButton(onPressed:sync, child:Text('待同步 $pending 条，点击重试')),
        OutlinedButton(onPressed: () async {
          try { await channel.invokeMethod('reminder'); if (mounted) setState(() => status='已发送学习提醒'); }
          catch (_) { if (mounted) setState(() => status='无法发送提醒，请检查通知权限'); }
        }, child:const Text('发送学习提醒')),
        for (final item in queue?.read().where((item) => item['status'] == 'failed') ?? <Map<String, dynamic>>[])
          Text('未同步：${item['error']}'),
      ])));
  }
}
