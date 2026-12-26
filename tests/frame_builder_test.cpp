#include "fray/ipc/message.hpp"

#include <cassert>
#include <string>

int main()
{
    fray::message::FrameBuilder builder;
    fray::message::FrameOptions options{fray::PROCESS_KIND_ELECTRON_MAIN, fray::COMMAND_TEST};
    options.destinationId = 7;
    options.payload = "hello";
    options.payloadType = fray::PAYLOAD_TYPE_JSON;
    options.targetProject = "Project";
    options.ttlMs = 5000;

    std::shared_ptr<const std::vector<F_uchar>> frame;
    assert(builder.build(options, frame) == fray::errors::NONE);
    fray::message::InData decoded;
    assert(fray::message::parseFrame(frame, decoded) == fray::errors::NONE);
    assert(decoded.prefix.version == 0 && decoded.header.protocol_version() == 0);
    assert(fray::message::isCommand(decoded.prefix, fray::COMMAND_TEST));
    assert(decoded.prefix.senderKind == fray::PROCESS_KIND_ENGINE);
    assert(decoded.prefix.destinationId == 7);
    assert(decoded.header.target_project() == "Project");
    assert(decoded.header.ttl_ms() == 5000);
    assert(decoded.header.payload_type() == fray::PAYLOAD_TYPE_JSON);
    assert(std::string(reinterpret_cast<const char *>(decoded.payload()), decoded.payloadSize()) == "hello");

    auto identified = fray::message::assignUid(frame, decoded.prefix);
    assert(identified != frame);
    fray::message::InData identifiedMessage;
    assert(fray::message::parseFrame(identified, identifiedMessage) == fray::errors::NONE);
    assert(identifiedMessage.prefix.uid == decoded.prefix.uid);
    assert(fray::message::assignUid(identified, identifiedMessage.prefix) == identified);
    fray::message::InData original;
    assert(fray::message::parseFrame(frame, original) == fray::errors::NONE);
    assert(original.prefix.uid != identifiedMessage.prefix.uid);
    auto second = fray::message::assignUid(frame, original.prefix);
    assert(second != frame && original.prefix.uid != identifiedMessage.prefix.uid);

    auto notice = identifiedMessage.prefix;
    notice.category = fray::MESSAGE_CATEGORY_MESSAGE;
    notice.operationId = fray::COMMAND_QUIT;
    assert(!fray::message::isCommand(notice, fray::COMMAND_QUIT));
    notice.operationId = fray::MSG_READY;
    assert(fray::message::isNotice(notice, fray::MSG_READY));
    assert(fray::message::isControl(notice));
    auto invalid = *identified;
    invalid[39] = 2;
    fray::message::Prefix rejected;
    assert(fray::message::decodePrefix(invalid.data(), invalid.size(), rejected) == fray::errors::INVALID_MESSAGE);
    fray::Header wrongVersion;
    wrongVersion.set_protocol_version(1);
    std::vector<F_uchar> invalidVersion(fray::message::PREFIX_SIZE + wrongVersion.ByteSizeLong());
    fray::message::Prefix invalidPrefix;
    invalidPrefix.length = wrongVersion.ByteSizeLong();
    invalidPrefix.headerLength = invalidPrefix.length;
    fray::message::encodePrefix(invalidPrefix, invalidVersion.data());
    assert(wrongVersion.SerializeToArray(invalidVersion.data() + fray::message::PREFIX_SIZE, invalidPrefix.headerLength));
    std::vector<F_uchar> rejectedBuild;
    assert(fray::message::buildFrame(fray::message::Prefix{}, wrongVersion, nullptr, 0, rejectedBuild) ==
        fray::errors::UNSUPPORTED_MESSAGE_VERSION);
    auto invalidFrame = std::make_shared<const std::vector<F_uchar>>(std::move(invalidVersion));
    assert(fray::message::parseFrame(invalidFrame, identifiedMessage) == fray::errors::UNSUPPORTED_MESSAGE_VERSION);

    options.payloadType = fray::PAYLOAD_TYPE_NONE;
    assert(builder.build(options, frame) == fray::errors::INVALID_MESSAGE);

    fray::message::FrameOptions multicast{fray::PROCESS_KIND_MULTICAST, fray::COMMAND_TEST};
    assert(builder.build(multicast, frame) == fray::errors::INVALID_MESSAGE);
    multicast.recipients = {{fray::PROCESS_KIND_ELECTRON_RENDERER, 0}, {fray::PROCESS_KIND_ELECTRON_RENDERER, 1}};
    assert(builder.build(multicast, frame) == fray::errors::NONE);
    assert(fray::message::parseFrame(frame, decoded) == fray::errors::NONE);
    assert(decoded.header.recipients_size() == 2 && decoded.header.recipients(1).id() == 1);
    multicast.recipients.push_back(multicast.recipients[0]);
    assert(builder.build(multicast, frame) == fray::errors::INVALID_MESSAGE);
}
