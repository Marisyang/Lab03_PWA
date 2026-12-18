import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

class AnswerQueue {
  AnswerQueue(this.preferences);
  final SharedPreferences preferences;
  static const key = 'qisi_flutter_answers_v1';

  List<Map<String, dynamic>> read() {
    final raw = preferences.getString(key);
    if (raw == null) return [];
    return (jsonDecode(raw) as List).map((item) => Map<String, dynamic>.from(item as Map)).toList();
  }

  Future<void> save(List<Map<String, dynamic>> queue) async {
    if (!await preferences.setString(key, jsonEncode(queue))) {
      throw StateError('无法保存离线答案');
    }
  }

  Future<void> add(Map<String, dynamic> item) async {
    final queue = read();
    if (queue.any((element) => element['client_id'] == item['client_id'])) return;
    queue.add(item);
    await save(queue);
  }
}
