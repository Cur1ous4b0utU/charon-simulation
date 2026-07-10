# Báo Cáo Kỹ Thuật: Trạng Thái Triển Khai ZK-ML Trong Hệ Thống Charon

## 1. Tổng Quan Kiến Trúc ZK-ML (Optimistic FRL)

Hệ thống Charon ứng dụng Federated Reinforcement Learning (FRL) để tự động hóa và tối ưu hóa định tuyến. Trong mô hình này, nút điều phối (Aggregator) thực hiện quá trình tổng hợp trọng số mô hình (FedAvg) từ các nút Watchtower. Việc thực thi thuật toán FedAvg trên 4869 tham số của mạng DQN tiêu tốn lượng tính toán rất lớn, nếu chạy trực tiếp trên Smart Contract sẽ vượt quá Block Gas Limit của Ethereum (ước tính >32 triệu Gas).

Để giải quyết vấn đề trên, hệ thống kết hợp mô hình Optimistic Rollup và Zero-Knowledge Machine Learning (ZK-ML):
- **Cơ chế Lạc quan (Optimistic):** Aggregator thực hiện phép tính FedAvg off-chain và gửi kết quả lên chuỗi kèm theo một khoản tiền cọc (bond).
- **Cơ chế Tranh chấp (Challenge-Response):** Trong một khoảng thời gian nhất định, nếu nút giám sát (Fisherman) phát hiện sai sót, họ có thể nộp tiền cọc để kích hoạt tranh chấp. 
- **Giải quyết Tranh chấp:** Khi có tranh chấp, Aggregator buộc phải tạo ra một Zero-Knowledge Proof (ZK-Proof) thông qua mạch ZK (Circom) để chứng minh tính đúng đắn của phép tính FedAvg. Bằng chứng này được xác minh trên chuỗi (on-chain) với độ phức tạp O(1). Nếu Bằng chứng không hợp lệ, Aggregator sẽ bị tịch thu tiền cọc (slashing).

## 2. Rào Cản Kỹ Thuật Cốt Lõi: Data Availability & Giới Hạn EIP-170

Khó khăn kỹ thuật lớn nhất khi tích hợp ZK-ML cho mô hình 4869 tham số liên quan đến bài toán Data Availability (DA) và khả năng xử lý của mạng blockchain:

- **Giới hạn Kích thước Smart Contract (EIP-170):** Nếu thiết lập 4869 tham số đầu vào dưới dạng Public Inputs trong mạch ZK, hợp đồng xác minh (Verifier Contract) được sinh ra sẽ có kích thước khoảng 824 KB. Kích thước này vượt xa giới hạn 24 KB cho phép của EIP-170, dẫn đến việc không thể deploy contract lên mạng lưới EVM.
- **Chi phí Tính toán Hàm Băm trong Mạch (In-circuit Hashing Constraints):** Để ràng buộc tính minh bạch của dữ liệu đầu vào mà không dùng Public Inputs, giải pháp thông thường là băm toàn bộ 4869 tham số (sử dụng hàm Keccak256 hoặc hàm thân thiện với ZK như Poseidon) ngay bên trong mạch ZK. Mã Hash kết quả sau đó được dùng làm Public Input duy nhất để đối chiếu với mã Hash trên chuỗi. Tuy nhiên, việc thực thi hàm băm dữ liệu lớn bên trong mạch số học (arithmetic circuit) làm bùng nổ số lượng phương trình ràng buộc (constraints) lên mức hàng triệu. Điều này làm tăng đột biến độ phức tạp thuật toán, đòi hỏi tài nguyên RAM khổng lồ và khiến thời gian tạo Proof (Proving Time) không còn khả thi trên phần cứng tiêu chuẩn.

## 3. Cài Đặt Thực Nghiệm Hiện Tại: Kỹ Thuật Nén Public Input (Private Witness Compression)

Để vượt qua các giới hạn trên và phục vụ mục tiêu đo lường năng lực cốt lõi của hệ thống, hiện tại Charon đang áp dụng kỹ thuật Nén Public Input:

- **Thiết lập Dữ liệu Ẩn (Private Input):** Toàn bộ 4869 tham số đầu vào của mạng DQN và kết quả FedAvg được thiết lập làm Dữ liệu Ẩn (Private Input) trong mạch ZK. Do đó, chúng không bị đưa vào mã nguồn của Verifier Contract, giải quyết triệt để vấn đề EIP-170.
- **Sử dụng ID Định danh (Public Input):** Mạch ZK chỉ giữ duy nhất một biến công khai là `modelId` (Định danh của đề xuất đang bị tranh chấp trên chuỗi). Biến này giúp Smart Contract liên kết Bằng chứng 256 bytes được nộp với đúng phiên làm việc tương ứng.
- **Thực thi Tính toán Thực tế:** Mạch ZK hiện tại thực thi và chứng minh tính hợp lệ của logic toán học FedAvg trên toàn bộ 4869 tham số thật. Nó tiêu tốn khoảng 160.000 constraints, Proving Time tốn khoảng 7.6 giây và tiêu thụ 1.4 GB RAM, tạo ra Bằng chứng chuẩn Groth16.
- **Giới hạn Của Phương Pháp (Limitation):** Phương pháp này giúp đo lường chính xác chi phí điện toán thuần túy cho logic AI bên trong mạch ZK. Tuy nhiên, do đầu vào là Private Input và đã cắt bỏ công đoạn Hash đối chiếu on-chain, hệ thống hiện tại chưa thể chứng minh tính minh bạch của dữ liệu (Data Availability). Cụ thể, Smart Contract chỉ biết phép tính FedAvg được thực hiện đúng thuật toán, nhưng không thể xác nhận 4869 tham số ẩn bên trong mạch có thực sự khớp với dữ liệu gốc của các Watchtower hay không.

## 4. Hướng Phát Triển Hoàn Thiện: Tích hợp DA Layer và KZG Commitments

Để hệ thống đạt đến trạng thái production thực tế, bài toán Data Availability cần được giải quyết bằng các công nghệ tiên tiến đang được áp dụng bởi các dự án ZK-ML chuyên biệt (như Modulus Labs, Giza):

1. **Lưu Trữ Off-chain (DA Layer):** 4869 tham số sẽ được đóng gói thành một Blob và lưu trữ trên một Data Availability Layer chuyên biệt (ví dụ: Celestia) hoặc tận dụng EIP-4844 Blobs của Ethereum. Việc này giúp lưu trữ dữ liệu khối lượng lớn với chi phí cực thấp.
2. **KZG Polynomial Commitments:** DA Layer sẽ trả về một Cam kết Đa thức KZG (KZG Commitment) đại diện cho khối lượng dữ liệu đó. Smart Contract chỉ cần lưu trữ đoạn Cam kết ngắn gọn này.
3. **Xác minh KZG trong Mạch ZK:** Thay vì sử dụng hàm băm tốn kém, mạch ZK sẽ được tích hợp các phép toán trên đường cong Elliptic (Pairing-based cryptography) để xác minh KZG evaluation proof. Quá trình này chứng minh bằng toán học rằng bộ dữ liệu đang được tính toán bên trong mạch ZK khớp hoàn toàn với KZG Commitment đang nằm trên Smart Contract.

## 5. Đề Xuất Xin Ý Kiến Giảng Viên Hướng Dẫn

Dựa trên các phân tích kỹ thuật về rào cản EIP-170 và chi phí của Data Availability ở trên, em xin ý kiến của thầy về định hướng thực nghiệm tiếp theo cho phần ZK-ML:

**Lựa chọn 1: Giữ nguyên cấu hình hiện tại (Kỹ thuật Nén Public Input)**
Tập trung báo cáo vào thiết kế luồng kiến trúc Interactive Fraud Proof và dùng kết quả hiện tại để chứng minh tính khả thi điện toán (computational feasibility) của thuật toán FRL phân tán bên trong mạch ZK (đo lường constraints, RAM, Proving Time).

**Lựa chọn 2: Triển khai hoàn thiện kiến trúc DA Layer + KZG Commitments**
Thực hiện xây dựng thêm Data Availability Layer và lập trình mạch Circom để xác minh KZG Commitment. Hướng đi này sẽ giải quyết bài toán xác minh tính toàn vẹn của dữ liệu gốc, nhưng sẽ mở rộng đáng kể phạm vi của đề tài sang Cryptography và có nguy cơ vượt quá năng lực biên dịch của phần cứng hiện tại.

Em xin ý kiến thầy xem Lựa chọn 1 đã đủ cơ sở thực nghiệm cho bài báo cáo nghiên cứu hiện tại chưa, hay hệ thống phải nâng cấp lên mức độ của Lựa chọn 2 ạ?
