import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:qisi_flutter/answer_queue.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('persists an answer and avoids adding the same id twice', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final queue = AnswerQueue(prefs);
    final answer = {'client_id': 'test_1', 'ts': 1, 'status': 'pending'};
    await queue.add(answer);
    await queue.add(answer);
    expect(queue.read(), [answer]);
    expect(AnswerQueue(prefs).read().single['client_id'], 'test_1');
  });
}
